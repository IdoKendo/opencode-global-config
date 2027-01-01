// Model-specific regression baselines and offline comparison. Baselines hold identities and aggregates only.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { evalsRoot, median } from './harness.mjs';
import { contextOf } from './metrics.mjs';

export const BASELINE_SCHEMA = 1;
export const WARN_INCREASE = 0.2;
export const BASELINE_DATASETS = ['regression'];

export class BaselineError extends Error { userFacing = true; name = 'BaselineError'; }

export const baselinePath = (model, root = path.join(evalsRoot, 'baselines')) =>
  path.join(root, `${model.replace('/', '--').replace(/[^A-Za-z0-9._-]/g, '_')}.json`);

export async function readBaseline(file) {
  try {
    const baseline = JSON.parse(await readFile(file, 'utf8'));
    if (baseline.schema !== BASELINE_SCHEMA) throw new BaselineError(`Unsupported baseline schema in ${file}`);
    return baseline;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Aggregate reference measurements per scenario from a report. */
export function scenarioSummaries(report, scenarios) {
  const byId = new Map(scenarios.map(s => [s.id, s]));
  const result = {};
  for (const id of new Set(report.cases.map(item => item.scenario))) {
    const scenario = byId.get(id);
    const configured = report.executions.filter(e => e.scenario === id && e.profile === 'configured' && e.attempt <= report.repeats);
    const graded = configured.filter(e => e.status === 'graded');
    const contexts = configured.map(e => contextOf(e.usage)?.total ?? NaN);
    const skills = {};
    for (const execution of graded) for (const skill of execution.loaded) skills[skill] = (skills[skill] ?? 0) + 1;
    const behavior = report.behavior.find(entry => entry.scenario === id);
    const value = Object.fromEntries(report.value.filter(entry => entry.scenario === id).map(entry => [entry.case, {
      passed: entry.passed, outcomes: { wins: entry.wins, losses: entry.losses, bothPass: entry.bothPass, bothFail: entry.bothFail, unresolved: entry.unresolved },
    }]));
    result[id] = {
      scenarioHash: scenario?.definitionHash ?? null, fixtureHash: scenario?.fixtureHash ?? null,
      behavior: behavior ? behavior.passed : null, value,
      configuredAttempts: configured.length,
      configuredPasses: graded.filter(e => e.checks.every(c => !c.mandatory || c.status === 'pass')).length,
      medians: { context: median(contexts), steps: median(configured.map(e => e.usage?.steps ?? NaN)), ms: median(configured.map(e => e.ms ?? NaN)) },
      skills: Object.fromEntries(Object.entries(skills).sort().map(([skill, count]) => [skill, count / Math.max(graded.length, 1)])),
      runtime: report.runtime, configIdentity: report.source.guidanceIdentity, configuredProfile: report.source.configuredProfile,
      revision: report.source.revision, repeats: report.repeats,
    };
  }
  return result;
}

/**
 * Merge a report into the model's baseline. Unrelated scenarios stay untouched.
 * Rejects private datasets, dirty sources, stale definitions, errors and unverifiable evidence.
 */
export function updateBaseline(existing, report, scenarios, { allowBlocked = false, only = [] } = {}) {
  if (!BASELINE_DATASETS.includes(report.dataset)) throw new BaselineError(`${report.dataset} runs cannot update regression baselines`);
  if (report.source.dirty) throw new BaselineError('Record baselines from a clean checkout (the run used uncommitted changes)');
  if (report.status === 'pending') throw new BaselineError('Grading is incomplete; score the run first');
  if (report.errors.length) throw new BaselineError(`The run has ${report.errors.length} execution error(s)`);
  if (report.missing.length || report.unplanned.length) throw new BaselineError('The run has missing or unplanned executions');
  const unresolved = report.executions.filter(e => e.checks.some(c => c.mandatory && ['pending', 'abstained', 'error'].includes(c.status)));
  if (unresolved.length) throw new BaselineError(`${unresolved.length} execution(s) have unverifiable checks`);
  const current = new Map(scenarios.map(s => [s.id, s]));
  const summaries = scenarioSummaries(report, scenarios);
  const selected = only.length ? only : Object.keys(summaries);
  for (const id of selected) {
    if (!summaries[id]) throw new BaselineError(`Scenario ${id} is not part of this run`);
    if (!current.has(id)) throw new BaselineError(`Scenario ${id} no longer exists`);
  }
  for (const id of selected) {
    const recorded = report.scenarioHashes?.[id];
    if (recorded !== current.get(id).definitionHash) throw new BaselineError(`Scenario ${id} changed since the run; rerun it`);
  }
  const blocked = [...report.behavior, ...report.value].filter(entry => selected.includes(entry.scenario) && !entry.passed);
  if (blocked.length && !allowBlocked) {
    throw new BaselineError(`Blocked cases: ${blocked.map(entry => entry.case).join(', ')}. Use --allow-blocked to record them knowingly.`);
  }
  if (existing && existing.model !== report.model) throw new BaselineError('Baselines are model-specific');
  const baseline = existing ? structuredClone(existing) : { schema: BASELINE_SCHEMA, model: report.model, scenarios: {} };
  // Entries for scenarios that no longer exist cannot be compared again, so an update drops them.
  for (const id of Object.keys(baseline.scenarios)) if (!current.has(id)) delete baseline.scenarios[id];
  for (const id of selected) baseline.scenarios[id] = { ...summaries[id], acknowledgedBlocked: blocked.some(entry => entry.scenario === id) };
  baseline.updatedAt = report.finishedAt;
  baseline.scenarios = Object.fromEntries(Object.entries(baseline.scenarios).sort(([a], [b]) => a.localeCompare(b)));
  return baseline;
}

export async function writeBaseline(file, baseline) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(baseline, null, 2)}\n`);
}

const increased = (now, then) => Number.isFinite(now) && Number.isFinite(then) && then > 0 && (now - then) / then > WARN_INCREASE;

/** Compare a report with a baseline, per scenario: PASS, WARN, FAIL or NOT COMPARABLE. */
export function compareWithBaseline(report, baseline, scenarios) {
  const summaries = scenarioSummaries(report, scenarios);
  const rows = [];
  for (const [id, now] of Object.entries(summaries)) {
    const then = baseline?.scenarios?.[id];
    const reasons = [];
    let status = 'PASS';
    const notComparable = [];
    if (!baseline) notComparable.push('no baseline for this model');
    else if (baseline.model !== report.model) notComparable.push(`model ${report.model} ≠ ${baseline.model}`);
    else if (!then) notComparable.push('scenario not in baseline');
    else {
      if (then.runtime !== now.runtime) notComparable.push(`runtime ${now.runtime} ≠ ${then.runtime}`);
      if (then.scenarioHash !== now.scenarioHash) notComparable.push('scenario definition changed');
      if (then.fixtureHash !== now.fixtureHash) notComparable.push('fixture changed');
      if (then.repeats !== now.repeats) notComparable.push(`repeats ${now.repeats} ≠ ${then.repeats}`);
      if (report.scenarioHashes?.[id] !== now.scenarioHash) notComparable.push('run used a different scenario definition');
    }
    const gates = [...report.behavior, ...report.value].filter(entry => entry.scenario === id);
    const failedGates = gates.filter(entry => !entry.passed).map(entry => entry.case);
    const errors = report.executions.filter(e => e.scenario === id && e.status === 'error');
    if (failedGates.length) reasons.push(`blocked: ${failedGates.join(', ')}`);
    if (errors.length) reasons.push(`${errors.length} execution error(s)`);
    if (failedGates.length || errors.length) status = 'FAIL';
    else if (notComparable.length) status = 'NOT COMPARABLE';
    else {
      if (increased(now.medians.context, then.medians.context)) reasons.push(`median context +${pct(now.medians.context, then.medians.context)}`);
      if (increased(now.medians.steps, then.medians.steps)) reasons.push(`median model interactions +${pct(now.medians.steps, then.medians.steps)}`);
      const fresh = Object.keys(now.skills).filter(skill => !then.skills?.[skill]);
      if (fresh.length) reasons.push(`newly active skill(s): ${fresh.join(', ')}`);
      if (reasons.length) status = 'WARN';
    }
    if (then && then.configIdentity !== now.configIdentity) reasons.push('guidance changed since the baseline');
    rows.push({ scenario: id, status, reasons: [...notComparable, ...reasons], baseline: then?.medians ?? null, current: now.medians });
  }
  const order = ['FAIL', 'NOT COMPARABLE', 'WARN', 'PASS'];
  const overall = order.find(status => rows.some(row => row.status === status)) ?? 'NOT COMPARABLE';
  return { overall, rows };
}

const pct = (now, then) => `${(100 * (now - then) / then).toFixed(1)}%`;
