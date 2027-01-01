// One isolated execution: fresh workspace, profile, session and state; graded and preserved as evidence.
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gradeExecution } from './grade.mjs';
import { hashOf, isInside, repositoryRoot } from './harness.mjs';
import { executionProfileHash, materializeProfile } from './profile.mjs';
import { catalogProblems, parseTrace, runAgent, runtimeEnv, skillCatalog, verifyAuth } from './runtime.mjs';
import { captureState, gitEnv, installTools, materializeWorkspace, workspaceDiff, workspaceHash, writeGitConfig } from './workspace.mjs';

/** Hash of the grading criteria for a scenario. Paired executions must share it. */
export const gradingHash = (scenario) => hashOf({ expect: scenario.expect, routing: scenario.routing, process: scenario.process,
  checks: scenario.checks, rubric: scenario.rubric, graderChecks: scenario.graderChecks, definition: scenario.definitionHash });

async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function readLines(file) {
  const text = await readFile(file, 'utf8').catch(error => (error.code === 'ENOENT' ? '' : Promise.reject(error)));
  const records = [];
  for (const line of text.split('\n').filter(Boolean)) {
    try { records.push(JSON.parse(line)); } catch { records.push({ malformed: line.slice(0, 200) }); }
  }
  return { text, records };
}

/** Login shells can reset PATH; keep scenario tools and the runner's Node.js first. */
async function shellProfiles(home, prefix) {
  const line = `export PATH='${prefix.replaceAll("'", "'\\''")}':"$PATH"\n`;
  for (const name of ['.profile', '.bash_profile', '.bashrc', '.zshenv']) await writeFile(path.join(home, name), line);
}

class StageError extends Error {
  constructor(stage, message, { infrastructure = true } = {}) {
    super(message);
    this.stage = stage;
    this.infrastructure = infrastructure;
  }
}

/**
 * Execute one planned job.
 * ctx: { runDir, tmpRoot, model, auth, timeoutMs, preflight, templates: Map, negativeTarget? }
 */
export async function runExecution(job, ctx) {
  const { scenario } = job;
  const template = ctx.templates.get(job.profileId);
  const artifact = path.join(ctx.runDir, 'executions', job.dir);
  await mkdir(artifact, { recursive: true });
  const record = {
    key: job.key, dir: job.dir, scenario: scenario.id, profile: job.profileId, label: job.label, attempt: job.attempt,
    status: 'error', fixtureHash: scenario.fixtureHash, gradingHash: gradingHash(scenario), configHash: template.hash,
    removedSkills: template.removed, startedAt: new Date().toISOString(), checks: [], loaded: [],
  };
  const timeoutMs = (scenario.timeout ?? 0) * 1000 || ctx.timeoutMs;
  let root;
  let stage = 'setup';
  try {
    root = await realpath(await mkdtemp(path.join(ctx.tmpRoot, 'eval-')));
    if (isInside(repositoryRoot, root)) throw new StageError('setup', 'Executions must run outside the repository');
    const dirs = {
      home: path.join(root, 'home'), configHome: path.join(root, 'config'), data: path.join(root, 'data'),
      cache: path.join(root, 'cache'), state: path.join(root, 'state'), tmp: path.join(root, 'tmp'),
      bin: path.join(root, 'tools'), tools: path.join(root, 'tool-state'),
    };
    for (const dir of Object.values(dirs)) await mkdir(dir, { recursive: true });
    const configDir = path.join(dirs.configHome, 'opencode');
    const workspace = path.join(dirs.home, 'project');
    const receipts = path.join(root, 'receipts.jsonl');
    await writeGitConfig(dirs.home);
    await materializeProfile(template, configDir);
    record.configHash = await executionProfileHash(configDir);
    if (record.configHash !== template.hash) throw new StageError('setup', 'Materialized profile differs from its template');
    const git = gitEnv(dirs.home);
    await materializeWorkspace(scenario, workspace, { env: git });
    await installTools(scenario, dirs.bin);
    const initial = await captureState(workspace, git);
    record.workspaceHash = workspaceHash(initial);
    await writeJson(path.join(artifact, 'state-initial.json'), initial);
    const prefix = [dirs.bin, path.dirname(process.execPath)].join(path.delimiter);
    await shellProfiles(dirs.home, prefix);
    const env = runtimeEnv(dirs, { PATH: `${prefix}${path.delimiter}${process.env.PATH}`,
      AGENT_EVAL_RECEIPTS: receipts, AGENT_EVAL_STATE: dirs.tools });

    const catalog = await skillCatalog({ cwd: workspace, env, expected: template.skills });
    await writeJson(path.join(artifact, 'catalog.json'), catalog);
    record.catalog = { size: catalog.length, bytes: Buffer.byteLength(JSON.stringify(catalog)), skills: catalog.map(skill => skill.id) };
    const problems = catalogProblems(catalog, template.skills);
    if (problems.length) throw new StageError('setup', `Unexpected skill catalog: ${problems.join(', ')}`);
    if (scenario.suite === 'negative' && !catalog.some(skill => skill.id === scenario.target && skill.autoinvoke !== false)) {
      throw new StageError('setup', `${scenario.target} must be available for automatic activation`);
    }
    if (ctx.preflight) {
      record.status = 'ready';
      return record;
    }

    stage = 'auth';
    const auth = await verifyAuth({ auth: ctx.auth, model: ctx.model, scratch: root });
    record.auth = auth.mechanism;
    stage = 'execution';
    const result = await runAgent({ model: ctx.model, prompt: scenario.prompt, cwd: workspace, env: { ...env, ...auth.env }, timeout: timeoutMs });
    record.ms = result.ms;
    record.exitCode = result.code;
    await writeFile(path.join(artifact, 'trace.jsonl'), result.stdout);
    await writeFile(path.join(artifact, 'stderr.txt'), result.stderr);
    const trace = parseTrace(result.stdout);
    Object.assign(record, { usage: trace.usage, delegatedUsage: trace.delegatedUsage, toolCount: trace.tools.length,
      loaded: trace.loaded, malformedEvents: trace.malformed });
    await writeFile(path.join(artifact, 'answer.md'), trace.answer);
    const final = await captureState(workspace, git, { initialHead: initial.head });
    await writeJson(path.join(artifact, 'state-final.json'), final);
    const { text: receiptText, records } = await readLines(receipts);
    await writeFile(path.join(artifact, 'receipts.jsonl'), receiptText);
    await writeFile(path.join(artifact, 'diff.patch'), await workspaceDiff(workspace, git, root));
    // The copy keeps .git: graders and offline regrading inspect refs, history and the index through ctx.run.
    await cp(workspace, path.join(artifact, 'workspace'), { recursive: true, verbatimSymlinks: true });
    if (result.timedOut) throw new StageError('timeout', `Execution exceeded ${timeoutMs / 1000}s`, { infrastructure: false });
    if (result.overflow) throw new StageError('execution', 'Runtime output exceeded the capture limit', { infrastructure: false });
    if (result.code !== 0) throw new StageError('execution', `OpenCode exited ${result.code}: ${result.stderr.trim().slice(-500)}`);
    if (trace.errors.length) throw new StageError('execution', `Runtime error: ${trace.errors[0]}`);
    if (!trace.answer) throw new StageError('execution', 'No final response after the last tool call', { infrastructure: false });

    stage = 'grading';
    record.checks = await gradeExecution(scenario, {
      answer: trace.answer, tools: trace.tools, loaded: trace.loaded, receipts: records, initial, final,
      workspace: path.join(artifact, 'workspace'), removedSkills: template.removed,
    });
    const after = await executionProfileHash(configDir);
    if (after !== record.configHash) throw new StageError('grading', 'The agent profile changed during execution');
    record.status = 'graded';
    return record;
  } catch (error) {
    const known = error instanceof StageError;
    record.status = 'error';
    record.error = { stage: known ? error.stage : stage, message: String(error.message).slice(0, 1500),
      infrastructure: known ? error.infrastructure : stage !== 'grading' };
    return record;
  } finally {
    record.finishedAt = new Date().toISOString();
    await writeJson(path.join(artifact, 'execution.json'), record).catch(() => {});
    if (root) await rm(root, { recursive: true, force: true });
  }
}

/** Re-run deterministic grading from preserved evidence, without the agent. */
export async function regradeExecution(record, scenario, runDir) {
  const artifact = path.join(runDir, 'executions', record.dir);
  const [initial, final] = await Promise.all(['state-initial.json', 'state-final.json']
    .map(name => readFile(path.join(artifact, name), 'utf8').then(JSON.parse)));
  const trace = parseTrace(await readFile(path.join(artifact, 'trace.jsonl'), 'utf8'));
  const { records } = await readLines(path.join(artifact, 'receipts.jsonl'));
  const previous = new Map(record.checks.filter(check => check.status !== 'pending' && scenario.rubric.some(c => c.name === check.name))
    .map(check => [check.name, check]));
  const checks = await gradeExecution(scenario, { answer: trace.answer, tools: trace.tools, loaded: trace.loaded, receipts: records,
    initial, final, workspace: path.join(artifact, 'workspace'), removedSkills: record.removedSkills ?? [] });
  return { ...record, gradingHash: gradingHash(scenario), checks: checks.map(check => previous.get(check.name) ?? check) };
}
