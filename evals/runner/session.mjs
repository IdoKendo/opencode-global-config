// Run orchestration: plan, isolated parallel executions, blind grading and reporting.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyVerdicts, buildSheet, runJudge, validateLabels, writeManualSheet } from './blind.mjs';
import { evaluateRun } from './evaluate.mjs';
import { regradeExecution, runExecution } from './executor.mjs';
import { command, exists, isInside, pool, repositoryRoot } from './harness.mjs';
import { attemptRange, buildPlan, judgeCalls } from './plan.mjs';
import { loadGuidance, writeProfileTemplate } from './profile.mjs';
import { buildReport, consoleSummary, writeReport } from './report.mjs';
import { runtimeVersion } from './runtime.mjs';

export const RUN_STATE = 'run.json';

export async function provenance() {
  const revision = await command('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot });
  const status = await command('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: repositoryRoot });
  if (revision.code !== 0 || status.code !== 0) throw new Error('Cannot determine source provenance');
  return { revision: revision.stdout.trim(), dirty: Boolean(status.stdout.trim()) };
}

export function temporaryRoot() {
  const root = path.resolve(process.env.AGENT_EVAL_TMPDIR || tmpdir());
  if (isInside(repositoryRoot, root)) throw Object.assign(new Error('AGENT_EVAL_TMPDIR must be outside the repository'), { userFacing: true });
  return root;
}

const serializeJob = ({ key, scenario, profileId, label, attempt, dir }) => ({ key, scenario: scenario.id, profileId, label, attempt, dir });

/** Plan summary shown before inference. */
export function describePlan({ cases, plan, repeats, model, dataset, manual, preflight }) {
  const judges = manual || preflight ? 0 : judgeCalls(plan.executions);
  const lines = [
    `Model ${model} · dataset ${dataset}`,
    preflight ? `Preflight · ${plan.executions.length} profile and fixture checks · no inference`
      : `${cases.length} case(s) · ${repeats} attempt(s) · ${plan.executions.length} agent execution(s) · ${judges} judge call(s)${manual ? ' (manual blind grading)' : ''}`,
  ];
  for (const item of cases) lines.push(`  ${item.type.padEnd(8)} ${item.key}`);
  return lines;
}

class Session {
  constructor(options) {
    Object.assign(this, options);
    this.executions = new Map();
    this.judges = [];
    this.stopped = null;
    this.log = options.log ?? console.log;
  }

  async prepare() {
    this.guidance = await loadGuidance();
    this.templates = new Map();
    for (const [id, spec] of this.plan.profiles) {
      this.templates.set(id, await writeProfileTemplate(this.guidance, spec, path.join(this.runDir, 'profiles', `p${spec.index}`)));
    }
  }

  async execute(jobs) {
    let done = 0;
    const ctx = { runDir: this.runDir, tmpRoot: this.tmpRoot, model: this.state.model, auth: this.state.auth,
      timeoutMs: this.timeoutMs, preflight: this.preflight, templates: this.templates };
    const { skipped } = await pool(jobs, this.concurrency, async (job) => {
      const record = await runExecution(job, ctx);
      this.executions.set(job.key, record);
      done++;
      const label = job.scenario.id;
      const failed = record.checks.filter(c => c.mandatory && c.status === 'fail').map(c => c.name);
      const profile = job.profileId === 'configured' ? 'configured' : `${job.label} ${job.dir.split('--').at(-2)}`;
      this.log(`[${done}/${jobs.length}] ${label} · ${profile} · attempt ${job.attempt} · ${record.status}`
        + (record.error ? ` · ${record.error.stage}: ${record.error.message.split('\n')[0].slice(0, 200)}` : failed.length ? ` · failed: ${failed.join(', ')}` : ''));
      if (record.error?.infrastructure && !this.preflight) this.stopped ??= `${job.key}: ${record.error.message}`;
    }, { shouldStop: () => Boolean(this.stopped) });
    if (skipped.length) this.log(`Stopped after an infrastructure failure; ${skipped.length} queued execution(s) skipped.`);
    return skipped;
  }

  async answer(record) {
    return readFile(path.join(this.runDir, 'executions', record.dir, 'answer.md'), 'utf8');
  }

  /** Blind-grade pending rubric criteria for the given execution keys. */
  async gradeSemantics(keys, phase) {
    const items = [];
    for (const key of keys) {
      const record = this.executions.get(key);
      if (record?.status !== 'graded' || !record.checks.some(c => c.status === 'pending')) continue;
      items.push({ key, scenario: this.scenarios.get(record.scenario), answer: await this.answer(record) });
    }
    if (!items.length) return;
    const { sheet, keys: answerKeys } = buildSheet(`${this.state.run}:${phase}`, items);
    const blindDir = path.join(this.runDir, 'blind', phase);
    await writeManualSheet(blindDir, sheet, answerKeys);
    if (this.state.manual) {
      this.state.pending = true;
      this.log(`Blind grading pending: fill ${path.join(blindDir, 'labels.json')} (template: labels.template.json, sheet: sheet.md), then run \`score ${this.runDir}\`.`);
      return;
    }
    const judgeModel = this.state.judgeModel ?? this.state.model;
    const { results } = await pool(sheet.batches, Math.min(this.concurrency, 3), async (batch) => {
      const outcome = await runJudge(batch, { model: judgeModel, auth: this.state.auth, tmpRoot: this.tmpRoot });
      await writeFile(path.join(blindDir, `judge-${batch.id}.json`), `${JSON.stringify(outcome, null, 2)}\n`);
      return outcome;
    });
    const verdicts = Object.assign({}, ...results.map(r => r.verdicts));
    await writeFile(path.join(blindDir, 'labels.json'), `${JSON.stringify({ run: sheet.run, verdicts }, null, 2)}\n`);
    applyVerdicts(this.executions, answerKeys, verdicts, `model:${judgeModel}`);
    // execution.json is the evidence that rescoring, promotion and the CI summary read, so it must hold the verdicts.
    await this.persist(items.map(item => item.key));
    this.judges.push(...results.map(r => r.usage));
    this.state.judgeBatches = (this.state.judgeBatches ?? 0) + results.length;
  }

  evaluate() {
    const plannedExecutions = this.state.plannedExecutions.map(job => ({ ...job, scenario: this.scenarios.get(job.scenario) }));
    return evaluateRun({ cases: this.cases, repeats: this.state.repeats, plannedPairs: this.state.plannedPairs,
      plannedExecutions, executions: this.executions, dataset: this.state.dataset });
  }

  async finish(notes) {
    const current = await loadGuidance();
    let result = this.preflight ? preflightResult(this.executions, this.state) : this.evaluate();
    if (current.identity !== this.guidance.identity) {
      notes.push('The guidance under evaluation changed during the run. Results are invalid.');
      result = { ...result, status: 'blocked' };
    }
    if (this.stopped) notes.push(`Stopped early after an infrastructure failure: ${this.stopped.slice(0, 300)}`);
    this.state.wallMs = Date.now() - Date.parse(this.state.createdAt);
    await this.save();
    const report = buildReport({ state: this.state, cases: this.cases, result, executions: this.executions, judges: this.judges, notes });
    report.scenarioHashes = this.state.scenarioHashes;
    await writeReport(this.runDir, report, this.cases);
    return report;
  }

  async persist(keys) {
    for (const key of keys) {
      const record = this.executions.get(key);
      await writeFile(path.join(this.runDir, 'executions', record.dir, 'execution.json'), `${JSON.stringify(record, null, 2)}\n`);
    }
  }

  async save() {
    await writeFile(path.join(this.runDir, RUN_STATE), `${JSON.stringify({ ...this.state, judges: this.judges }, null, 2)}\n`);
  }
}

function preflightResult(executions, state) {
  const records = [...executions.values()];
  const ready = records.length === state.plannedExecutions.length && records.every(r => r.status === 'ready');
  return { behavior: [], value: [], negative: [], routing: null, missing: [], unplanned: [],
    reliability: { available: false, reason: 'preflight runs no inference' }, status: ready ? 'passed' : 'blocked' };
}

/** Run a new session. */
export async function runSession(options) {
  const { cases, suite, dataset, repeats, model, auth, preflight, out, log = console.log } = options;
  const attempts = preflight ? [1] : attemptRange(1, repeats);
  const plan = buildPlan(cases, attempts);
  if (!plan.executions.length) throw Object.assign(new Error('Empty execution plan'), { userFacing: true });
  const createdAt = new Date().toISOString();
  const run = `${createdAt.replace(/[:.]/g, '-')}-${suite}-${randomBytes(3).toString('hex')}`;
  const runDir = path.join(path.resolve(out), run);
  await mkdir(path.join(runDir, 'executions'), { recursive: true });
  const scenarios = new Map(cases.map(item => [item.scenario.id, item.scenario]));
  const session = new Session({
    ...options, plan, runDir, cases, scenarios, tmpRoot: temporaryRoot(), log,
    state: {
      run, createdAt, suite, dataset, model, judgeModel: options.judgeModel,
      auth: preflight ? 'none' : auth, manual: Boolean(options.manual),
      repeats: preflight ? 1 : repeats, runtime: await runtimeVersion(), source: await provenance(), selection: options.selection,
      preflight: Boolean(preflight),
      plannedExecutions: plan.executions.map(serializeJob), plannedPairs: plan.pairs,
      judgeCalls: options.manual || preflight ? 0 : judgeCalls(plan.executions),
      scenarioHashes: Object.fromEntries([...scenarios].map(([id, s]) => [id, s.definitionHash])),
    },
  });
  await session.prepare();
  session.state.source.guidanceIdentity = session.guidance.identity;
  session.state.source.configuredProfile = session.templates.get('configured')?.hash ?? null;
  session.state.profiles = Object.fromEntries([...session.templates].map(([id, t]) => [id, t.hash]));
  log(`Run ${runDir}`);
  await session.save();
  await session.execute(plan.executions);
  if (!preflight && !session.stopped) await session.gradeSemantics(plan.executions.map(job => job.key), 'initial');
  const report = await session.finish([]);
  for (const line of consoleSummary(report)) log(line);
  log(`${report.status} · ${report.completed}/${report.planned.executions} graded · ${path.join(runDir, 'report.html')}`);
  return { report, runDir };
}

/** Load a saved run for rescoring. The caller supplies cases reconstructed from trusted definitions. */
export async function loadRun(runDir) {
  const state = JSON.parse(await readFile(path.join(runDir, RUN_STATE), 'utf8'));
  const executions = new Map();
  const dir = path.join(runDir, 'executions');
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name, 'execution.json');
    if (entry.isDirectory() && await exists(file)) {
      const record = JSON.parse(await readFile(file, 'utf8'));
      executions.set(record.key, record);
    }
  }
  return { state, executions };
}

/**
 * Rescore a saved run: optional deterministic regrade, then blind labels or the model judge for pending
 * criteria, then fresh decisions and reports. The agent never runs again.
 */
export async function rescoreSession({ runDir, cases, regrade, manual, log = console.log }) {
  const { state, executions } = await loadRun(runDir);
  const scenarios = new Map(cases.map(item => [item.scenario.id, item.scenario]));
  for (const [id, hash] of Object.entries(state.scenarioHashes)) {
    if (scenarios.get(id)?.definitionHash !== hash) {
      throw Object.assign(new Error(`Scenario ${id} changed since the run; its evidence and grading criteria are incompatible`), { userFacing: true });
    }
  }
  const session = new Session({ runDir, cases, scenarios, tmpRoot: temporaryRoot(), concurrency: 3, log, state, preflight: state.preflight });
  session.executions = executions;
  session.judges = state.judges ?? [];
  session.guidance = await loadGuidance();
  if (regrade) {
    for (const [key, record] of executions) {
      if (record.status === 'graded') executions.set(key, await regradeExecution(record, scenarios.get(record.scenario), runDir));
    }
    log(`Regraded ${[...executions.values()].filter(r => r.status === 'graded').length} execution(s) from preserved evidence.`);
  }
  state.pending = false;
  if (manual !== undefined) state.manual = manual;
  const blindRoot = path.join(runDir, 'blind');
  for (const phase of await exists(blindRoot) ? await readdir(blindRoot) : []) {
    const dir = path.join(blindRoot, phase);
    const labelsFile = path.join(dir, 'labels.json');
    if (!await exists(labelsFile)) continue;
    const sheet = JSON.parse(await readFile(path.join(dir, 'sheet.json'), 'utf8'));
    const { keys } = JSON.parse(await readFile(path.join(dir, 'keys.json'), 'utf8'));
    const verdicts = validateLabels(sheet, JSON.parse(await readFile(labelsFile, 'utf8')));
    applyVerdicts(executions, keys, verdicts, state.manual ? 'human' : 'model');
  }
  const pending = [...executions.values()].filter(r => r.status === 'graded' && r.checks.some(c => c.status === 'pending')).map(r => r.key);
  if (pending.length) await session.gradeSemantics(pending, `rescore-${Date.now()}`);
  await session.persist([...executions.keys()]);
  const report = await session.finish([`Rescored from preserved evidence${regrade ? ' with deterministic regrading' : ''}.`]);
  for (const line of consoleSummary(report)) log(line);
  log(`${report.status} · ${path.join(runDir, 'report.html')}`);
  return { report, runDir };
}
