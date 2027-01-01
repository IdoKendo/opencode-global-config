// Command implementations. Offline commands never load credentials; every option is validated before inference.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import models from '../../models.json' with { type: 'json' };
import { compareWithBaseline, baselinePath, readBaseline, updateBaseline, writeBaseline } from './baseline.mjs';
import { buildSheet, runJudge, validateLabels, writeManualSheet } from './blind.mjs';
import { calibrationMetrics, formatRatio, loadCalibration } from './calibrate.mjs';
import { envSelectors, expandCases, selectCases } from './catalog.mjs';
import { exists, repositoryRoot } from './harness.mjs';
import { executionOutcome } from './score.mjs';
import { DEFAULT_CONCURRENCY, DEFAULT_TIMEOUT_SECONDS, MAX_CONCURRENCY, buildPlan, parseBounded, parseRepeats } from './plan.mjs';
import { parseModel } from './runtime.mjs';
import { describePlan, loadRun, rescoreSession, runSession, temporaryRoot } from './session.mjs';
import { validateAll, coverage } from './validate.mjs';

export class UsageError extends Error { userFacing = true; name = 'UsageError'; }

const RUN_SUITES = ['behavior', 'value', 'negative', 'combined', 'regression', 'development'];
const defaultOut = () => process.env.AGENT_EVAL_OUT || path.join(repositoryRoot, 'logs', 'evals');

function reject(condition, message) {
  if (condition) throw new UsageError(message);
}

function common(values) {
  const model = values.model || process.env.AGENT_EVAL_MODEL || models.groupLead;
  const { provider } = parseModel(model);
  const auth = values.auth ?? 'subscription';
  reject(!['subscription', 'api-key'].includes(auth), 'Use --auth subscription or --auth api-key');
  reject(auth === 'api-key' && provider !== 'openai', 'API-key mode supports only openai/* models');
  if (values['judge-model']) {
    const judge = parseModel(values['judge-model']);
    reject(auth === 'api-key' && judge.provider !== 'openai', 'API-key mode supports only openai/* judge models');
  }
  return {
    model, auth, judgeModel: values['judge-model'],
    concurrency: parseBounded(values.concurrency ?? process.env.AGENT_EVAL_CONCURRENCY, { name: 'Concurrency', min: 1, max: MAX_CONCURRENCY, fallback: DEFAULT_CONCURRENCY }),
    timeoutMs: 1000 * parseBounded(values.timeout ?? process.env.AGENT_EVAL_TIMEOUT, { name: 'Timeout', min: 10, max: 1800, fallback: DEFAULT_TIMEOUT_SECONDS }),
  };
}

async function catalogOrFail() {
  const { scenarios, problems } = await validateAll();
  if (problems.length) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    throw new UsageError('The catalog is invalid; run `validate`');
  }
  return scenarios;
}

const exitFor = (status) => ({ passed: 0, complete: 0, pending: 3 }[status] ?? 1);

export async function validateCommand(values, positionals) {
  reject(positionals.length, 'validate takes no selectors');
  const { scenarios, guidance, problems } = await validateAll();
  const cases = expandCases(scenarios);
  for (const problem of problems) console.error(`✗ ${problem}`);
  const count = (type, status) => cases.filter(item => item.type === type && (!status || item.status === status)).length;
  console.log(`${scenarios.length} scenarios · ${count('behavior')} behavior · ${count('value', 'active')} active value · `
    + `${count('value', 'experimental')} experimental · ${count('value', 'archived')} archived · ${count('negative')} negative controls`);
  const cover = coverage(scenarios, guidance);
  const gaps = (items, name) => items.filter(item => !item.covered).map(name);
  console.log(`Active value: ${cover.skills.filter(s => s.covered).length}/${cover.skills.length} model-invoked skills · `
    + `${cover.sections.filter(s => s.covered).length}/${cover.sections.length} AGENTS.md sections`);
  const missing = [...gaps(cover.skills, s => s.id), ...gaps(cover.sections, s => `AGENTS.md "${s.title}"`)];
  if (missing.length) console.log(`  without active value: ${missing.join(', ')}`);
  if (cover.manualSkills.length) console.log(`  user-invoked only (disable-model-invocation): ${cover.manualSkills.join(', ')}`);
  return problems.length ? 1 : 0;
}

export function describeCase(item) {
  const { scenario, comparison } = item;
  if (item.type !== 'value') return item.type;
  const scope = comparison.kind === 'skill' ? `without skill ${comparison.skill}`
    : comparison.kind === 'section' ? `without ${comparison.portion ? 'part of ' : ''}section "${comparison.section}"`
      : comparison.kind === 'instruction' ? `without one ${comparison.skill} instruction`
        : `proposal for ${comparison.skill ?? (comparison.section ? `"${comparison.section}"` : scenario.target)}`;
  return `${comparison.status} · ${scope}`;
}

export async function listCommand(values, positionals) {
  const scenarios = await catalogOrFail();
  const suite = values.suite ?? 'combined';
  const cases = selectCases(scenarios, { suite, selectors: [...positionals, ...envSelectors(process.env.AGENT_EVAL_CASES)],
    variants: values.variant ?? [], experimental: values.experimental, archived: values.archived });
  if (values.json) {
    console.log(JSON.stringify(cases.map(item => ({ key: item.key, type: item.type, status: item.status ?? null,
      target: item.scenario.target, title: item.comparison?.title ?? item.scenario.title })), null, 2));
    return 0;
  }
  console.log(`${suite} suite · ${cases.length} case(s)`);
  for (const item of cases) {
    console.log(`  ${item.key.padEnd(58)} ${describeCase(item)}`);
    console.log(`    ${item.comparison?.title ?? item.scenario.title}`);
  }
  return 0;
}

function selection(values, positionals) {
  return { suite: values.suite, selectors: [...positionals, ...envSelectors(process.env.AGENT_EVAL_CASES)],
    variants: values.variant ?? [], experimental: Boolean(values.experimental), archived: false };
}

async function catalogRun(values, positionals, { preflight }) {
  const suite = values.suite ?? (preflight ? 'combined' : undefined);
  reject(!suite, `Choose --suite ${RUN_SUITES.join(' | ')}`);
  reject(!RUN_SUITES.includes(suite), `Unknown suite "${suite}". Use ${RUN_SUITES.join(', ')}.`);
  reject(values.archived, 'Archived scenarios are available for inspection with `list --archived` only');
  reject(suite === 'negative' && (values.experimental || values.variant), 'Negative controls take no comparison options');
  reject(suite === 'behavior' && values.variant, 'Behavior runs have no comparison variants');
  reject(preflight && values.manual, 'Preflight runs no grading');
  const options = common(values);
  const repeats = parseRepeats(values.repeats ?? process.env.AGENT_EVAL_REPEATS);
  const scenarios = await catalogOrFail();
  const chosen = selection({ ...values, suite }, positionals);
  const cases = selectCases(scenarios, chosen);
  reject(!cases.length, 'Empty execution plan: no eligible cases');
  const dataset = suite === 'development' ? 'development' : values.experimental ? 'experimental' : 'regression';
  const plan = buildPlan(cases, preflight ? [1] : Array.from({ length: repeats }, (_, i) => i + 1));
  for (const line of describePlan({ cases, plan, repeats, model: options.model, dataset, manual: values.manual, preflight })) console.log(line);
  if (values['dry-run']) return 0;
  if (!preflight && options.auth === 'api-key') reject(!process.env.OPENAI_API_KEY?.trim(), 'Set OPENAI_API_KEY for --auth api-key');
  temporaryRoot();
  const { report } = await runSession({ ...options, cases, suite, dataset, repeats, manual: values.manual, preflight,
    out: values.out ?? defaultOut(), selection: chosen });
  return exitFor(report.status);
}

export const runCommand = (values, positionals) => catalogRun(values, positionals, { preflight: false });
export const preflightCommand = (values, positionals) => catalogRun(values, positionals, { preflight: true });

async function casesForRun(state) {
  return selectCases(await catalogOrFail(), state.selection);
}

export async function scoreCommand(values, positionals) {
  reject(positionals.length !== 1, 'Usage: score <run-dir> [--regrade] [--manual]');
  const runDir = path.resolve(positionals[0]);
  const { state } = await loadRun(runDir);
  const cases = await casesForRun(state);
  const { report } = await rescoreSession({ runDir, cases, regrade: values.regrade, manual: values.manual ? true : undefined });
  return exitFor(report.status);
}

async function readReport(runDir) {
  const file = path.join(path.resolve(runDir), 'report.json');
  reject(!await exists(file), `No report.json in ${runDir}`);
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function compareCommand(values, positionals) {
  reject(positionals.length !== 1, 'Usage: compare <run-dir> [--baseline file]');
  const report = await readReport(positionals[0]);
  const scenarios = await catalogOrFail();
  const file = values.baseline ? path.resolve(values.baseline) : baselinePath(report.model);
  const baseline = await readBaseline(file);
  const result = compareWithBaseline(report, baseline, scenarios);
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`${result.overall} · ${report.model} · baseline ${baseline ? path.relative(repositoryRoot, file) : 'missing'}`);
    for (const row of result.rows) console.log(`  ${row.status.padEnd(15)} ${row.scenario}${row.reasons.length ? ` · ${row.reasons.join('; ')}` : ''}`);
  }
  return { PASS: 0, WARN: 0, FAIL: 1 }[result.overall] ?? 3;
}

export async function baselineCommand(values, positionals) {
  reject(positionals.length < 1, 'Usage: baseline <run-dir> [scenario-id...] [--allow-blocked]');
  const [runDir, ...only] = positionals;
  const report = await readReport(runDir);
  const scenarios = await catalogOrFail();
  const file = values.baseline ? path.resolve(values.baseline) : baselinePath(report.model);
  const updated = updateBaseline(await readBaseline(file), report, scenarios, { allowBlocked: values['allow-blocked'], only });
  await writeBaseline(file, updated);
  console.log(`Updated ${path.relative(repositoryRoot, file)} · ${only.length || Object.keys(updated.scenarios).length} scenario(s)`);
  return 0;
}

async function calibrationSets(selectors) {
  const scenarios = await catalogOrFail();
  const chosen = scenarios.filter(s => s.calibration && (!selectors.length || selectors.some(sel => s.id === sel || s.target === sel || s.id.startsWith(`${sel}/`))));
  reject(!chosen.length, 'No calibration sets match');
  return Promise.all(chosen.map(loadCalibration));
}

function printCalibration(label, metrics) {
  console.log(`${metrics.passed ? 'PASS' : 'FAIL'} ${label} · ${metrics.judged} verdicts · precision ${formatRatio(metrics.precision)} · `
    + `recall ${formatRatio(metrics.recall)} · false rejections ${metrics.falseRejections} · false accepts ${metrics.falseAccepts} · abstentions ${metrics.abstentions}`);
  for (const row of metrics.disagreements) console.log(`    ${row.example} (${row.kind}) · ${row.criterion}: reference ${row.reference}, grader ${row.verdict}`);
}


export async function calibrateCommand(values, positionals) {
  const mode = values.mode;
  reject(!['judge', 'manual'].includes(mode), 'Use --mode judge or --mode manual');
  const forJudge = await calibrationSets(positionals);
  const root = values.from ? path.resolve(values.from) : path.join(values.out ?? defaultOut(), `calibration-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  if (mode === 'manual' && values.from) {
    let failed = false;
    for (const set of forJudge) {
      const dir = path.join(root, set.scenario.id.replaceAll('/', '--'));
      const sheet = JSON.parse(await readFile(path.join(dir, 'sheet.json'), 'utf8'));
      const { keys } = JSON.parse(await readFile(path.join(dir, 'keys.json'), 'utf8'));
      const verdicts = validateLabels(sheet, JSON.parse(await readFile(path.join(dir, 'labels.json'), 'utf8')));
      const metrics = calibrationMetrics(set.examples, observedFrom(verdicts, keys));
      printCalibration(`${set.scenario.id} (human)`, metrics);
      failed ||= !metrics.passed;
    }
    return failed ? 1 : 0;
  }
  const options = common(values);
  await mkdir(root, { recursive: true });
  let failed = false;
  for (const set of forJudge) {
    const dir = path.join(root, set.scenario.id.replaceAll('/', '--'));
    const items = set.examples.map(example => ({ key: example.id, scenario: set.scenario, answer: example.answer }));
    const { sheet, keys } = buildSheet(`calibration:${set.scenario.id}`, items);
    await writeManualSheet(dir, sheet, keys);
    if (mode === 'manual') continue;
    const verdicts = {};
    for (const batch of sheet.batches) {
      const outcome = await runJudge(batch, { model: options.judgeModel ?? options.model, auth: options.auth, tmpRoot: temporaryRoot() });
      Object.assign(verdicts, outcome.verdicts);
      await writeFile(path.join(dir, `judge-${batch.id}.json`), `${JSON.stringify(outcome, null, 2)}\n`);
    }
    const metrics = calibrationMetrics(set.examples, observedFrom(verdicts, keys));
    await writeFile(path.join(dir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
    printCalibration(`${set.scenario.id} (model ${options.judgeModel ?? options.model})`, metrics);
    failed ||= !metrics.passed;
  }
  if (mode === 'manual') {
    console.log(`Blind calibration sheets: ${root}. Fill labels.json in each directory, then run calibrate --mode manual --from ${root}.`);
    return 3;
  }
  return failed ? 1 : 0;
}

function observedFrom(verdicts, keys) {
  const observed = new Map();
  for (const [answer, criteria] of Object.entries(verdicts)) {
    for (const [criterion, entry] of Object.entries(criteria)) observed.set(`${keys[answer]}:${criterion}`, entry.verdict);
  }
  return observed;
}

/** Promotion evidence: three configured passes and at least one paired win for an experimental comparison. */
export async function promoteCommand(values, positionals) {
  reject(positionals.length !== 1 || !values.from, 'Usage: promote <case> --from <run-dir>');
  const [key] = positionals;
  const scenarios = await catalogOrFail();
  const item = expandCases(scenarios).find(c => c.key === key && c.type === 'value');
  reject(!item, `Unknown value case ${key}`);
  reject(item.status !== 'experimental', `${key} is ${item.status}; only experimental comparisons are promoted`);
  const { state, executions } = await loadRun(path.resolve(values.from));
  reject(state.scenarioHashes?.[item.scenario.id] !== item.scenario.definitionHash, 'The scenario changed since that run');
  const report = await readReport(values.from);
  const entry = report.value.find(v => v.case === key);
  reject(!entry, `${key} is not part of that run`);
  const pairs = state.plannedPairs.filter(pair => pair.case === key);
  const configuredPasses = pairs.filter(pair => executionOutcome(executions.get(pair.configured)).success === 'pass').length;
  const ready = configuredPasses >= 3 && entry.wins >= 1;
  console.log(`${ready ? 'ELIGIBLE' : 'NOT ELIGIBLE'} · ${key} · configured passes ${configuredPasses}/3 required · wins ${entry.wins}/1 required`);
  if (ready) {
    console.log('Before setting status = "active", verify the grading criteria, inspect alternative valid solutions and record them:');
    console.log('[comparisons.review]\ngrading = "..."\nalternatives = "..."');
  }
  return ready ? 0 : 1;
}
