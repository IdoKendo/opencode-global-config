// Blind semantic grading: anonymized, shuffled answer batches judged by a model or a human with one verdict format.
import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ANSWERS_PER_JUDGE } from './plan.mjs';
import { parseTrace, runAgent, runtimeEnv, verifyAuth } from './runtime.mjs';

export const VERDICTS = ['pass', 'fail', 'abstain'];

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const opaque = (bytes) => randomBytes(bytes).toString('hex');

/**
 * Build blind batches. items: [{ key, scenario, answer }]. Returns the sheet (safe to show graders)
 * and the private answer keys. Profiles, hypotheses and effect classes never enter the sheet.
 */
export function buildSheet(runId, items) {
  const keys = {};
  const batches = [];
  for (const group of Map.groupBy(items, item => item.scenario.id).values()) {
    const { scenario } = group[0];
    const shuffled = shuffle(group);
    for (let i = 0; i < shuffled.length; i += ANSWERS_PER_JUDGE) {
      const answers = shuffled.slice(i, i + ANSWERS_PER_JUDGE).map(item => {
        let id;
        do id = opaque(6); while (keys[id]);
        keys[id] = item.key;
        return { id, text: item.answer };
      });
      batches.push({ id: opaque(4), task: scenario.prompt,
        criteria: scenario.rubric.map(({ name, text }) => ({ name, text })), answers });
    }
  }
  return { sheet: { run: runId, batches }, keys };
}

export function sheetMarkdown(sheet) {
  const lines = ['# Blind grading sheet', '', `Run: \`${sheet.run}\``, '',
    'Judge each answer against each criterion independently. Accept semantically equivalent answers.',
    'Use `pass`, `fail` or `abstain` (insufficient evidence), and give short evidence for every verdict.',
    'Record verdicts in `labels.json` (start from `labels.template.json`).', ''];
  for (const batch of sheet.batches) {
    lines.push(`## Batch ${batch.id}`, '', '### Task', '', batch.task, '', '### Criteria', '');
    for (const criterion of batch.criteria) lines.push(`- \`${criterion.name}\`: ${criterion.text}`);
    for (const answer of batch.answers) lines.push('', `### Answer ${answer.id}`, '', '````text', answer.text, '````');
    lines.push('');
  }
  return lines.join('\n');
}

export function labelTemplate(sheet) {
  const verdicts = {};
  for (const batch of sheet.batches) {
    for (const answer of batch.answers) {
      verdicts[answer.id] = Object.fromEntries(batch.criteria.map(c => [c.name, { verdict: '', evidence: '' }]));
    }
  }
  return { run: sheet.run, verdicts };
}

/** Write a sheet for asynchronous human grading. */
export async function writeManualSheet(dir, sheet, keys) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'sheet.json'), `${JSON.stringify(sheet, null, 2)}\n`);
  await writeFile(path.join(dir, 'sheet.md'), sheetMarkdown(sheet));
  await writeFile(path.join(dir, 'labels.template.json'), `${JSON.stringify(labelTemplate(sheet), null, 2)}\n`);
  await writeFile(path.join(dir, 'keys.json'), `${JSON.stringify({ run: sheet.run, keys }, null, 2)}\n`);
}

/**
 * Validate labels against the sheet: the run must match, every answer and criterion must belong to
 * the sheet, and verdicts must use the shared format. Missing verdicts stay pending.
 */
export function validateLabels(sheet, labels) {
  if (labels?.run !== sheet.run) throw Object.assign(new Error('Labels belong to a different run'), { userFacing: true });
  const allowed = new Map(sheet.batches.flatMap(batch => batch.answers.map(answer => [answer.id, new Set(batch.criteria.map(c => c.name))])));
  const accepted = {};
  for (const [answer, criteria] of Object.entries(labels.verdicts ?? {})) {
    if (!allowed.has(answer)) throw Object.assign(new Error(`Unknown answer ID ${answer}`), { userFacing: true });
    for (const [criterion, entry] of Object.entries(criteria ?? {})) {
      if (!allowed.get(answer).has(criterion)) throw Object.assign(new Error(`Unknown criterion ${criterion} for answer ${answer}`), { userFacing: true });
      if (entry?.verdict === '' || entry?.verdict === undefined) continue;
      if (!VERDICTS.includes(entry.verdict)) throw Object.assign(new Error(`Invalid verdict for ${answer}/${criterion}: ${entry.verdict}`), { userFacing: true });
      if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) {
        throw Object.assign(new Error(`Verdict ${answer}/${criterion} needs supporting evidence`), { userFacing: true });
      }
      (accepted[answer] ??= {})[criterion] = { verdict: entry.verdict, evidence: entry.evidence.trim().slice(0, 1000) };
    }
  }
  return accepted;
}

/** Apply verdicts to execution records through the private keys. Abstentions stay unresolved. */
export function applyVerdicts(executions, keys, verdicts, source) {
  for (const [answer, criteria] of Object.entries(verdicts)) {
    const execution = executions.get(keys[answer]);
    if (!execution) continue;
    for (const check of execution.checks) {
      const entry = criteria[check.name];
      if (!entry || check.status !== 'pending') continue;
      check.status = entry.verdict === 'abstain' ? 'abstained' : entry.verdict;
      check.evidence = entry.evidence;
      check.grader = source;
    }
  }
}

export function judgePrompt(batch) {
  return [
    'You are a blind grader. Judge each answer to the task against each criterion independently.',
    'Accept semantically equivalent answers and alternative valid approaches. Do not reward length.',
    'Use "abstain" only when the answer gives insufficient evidence to decide.',
    'Do not use tools. Reply with JSON only, in exactly this shape:',
    '{"verdicts":[{"answer":"<answer id>","criterion":"<criterion name>","verdict":"pass|fail|abstain","evidence":"<short quote or reason>"}]}',
    'Include one entry for every answer and criterion pair.',
    '', '<task>', batch.task, '</task>', '', '<criteria>',
    ...batch.criteria.map(c => `<criterion name="${c.name}">${c.text}</criterion>`), '</criteria>', '',
    ...batch.answers.flatMap(answer => [`<answer id="${answer.id}">`, answer.text, '</answer>', '']),
  ].join('\n');
}

export function parseJudgeReply(text, batch) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return {};
  let parsed;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return {}; }
  const verdicts = {};
  const ids = new Set(batch.answers.map(a => a.id));
  const names = new Set(batch.criteria.map(c => c.name));
  for (const entry of Array.isArray(parsed.verdicts) ? parsed.verdicts : []) {
    if (!ids.has(entry?.answer) || !names.has(entry?.criterion) || !VERDICTS.includes(entry?.verdict)) continue;
    if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) continue;
    (verdicts[entry.answer] ??= {})[entry.criterion] = { verdict: entry.verdict, evidence: entry.evidence.trim().slice(0, 1000) };
  }
  return verdicts;
}

/** Judge one batch in an isolated profile that denies every tool and carries no project instructions. */
export async function runJudge(batch, { model, auth, tmpRoot, timeoutMs = 300_000 }) {
  const root = await realpath(await mkdtemp(path.join(tmpRoot, 'judge-')));
  try {
    const dirs = { home: path.join(root, 'home'), configHome: path.join(root, 'config'), data: path.join(root, 'data'),
      cache: path.join(root, 'cache'), state: path.join(root, 'state'), tmp: path.join(root, 'tmp') };
    for (const dir of Object.values(dirs)) await mkdir(dir, { recursive: true });
    await mkdir(path.join(dirs.configHome, 'opencode'), { recursive: true });
    await writeFile(path.join(dirs.configHome, 'opencode', 'opencode.json'), JSON.stringify({
      $schema: 'https://opencode.ai/config.json', permissions: [{ action: '*', resource: '*', effect: 'deny' }],
    }));
    const workspace = path.join(dirs.home, 'grading');
    await mkdir(workspace);
    const granted = await verifyAuth({ auth, model, scratch: root });
    const result = await runAgent({ model, prompt: judgePrompt(batch), cwd: workspace, env: runtimeEnv(dirs, granted.env), timeout: timeoutMs });
    const trace = parseTrace(result.stdout);
    return { verdicts: result.code === 0 ? parseJudgeReply(trace.answer, batch) : {},
      usage: { batch: batch.id, model, ms: result.ms, exitCode: result.code, timedOut: result.timedOut, answers: batch.answers.length, tokens: trace.usage } };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
