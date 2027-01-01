// Pure scoring: acceptance decisions, paired outcomes, reliability,
// and statistical confidence. No I/O.
import { summarizeChecks } from './grade.mjs';
import { attemptRange } from './plan.mjs';

export const OUTCOMES = ['win', 'loss', 'both-pass', 'both-fail', 'unresolved'];
const CONTRIBUTION = { win: 1, loss: -1, 'both-pass': 0, 'both-fail': 0 };
// Two-sided 95% Hoeffding bound for paired differences in [-1, 1]: 2·exp(-n·t²/2) = 0.05.
export const HOEFFDING_LOG_TERM = Math.log(40);

/** Validity and outcome of one execution from its checks. */
export function executionOutcome(execution) {
  if (!execution) return { valid: false, task: 'unresolved', success: 'unresolved', reason: 'missing execution' };
  if (execution.status !== 'graded') {
    return { valid: false, task: 'unresolved', success: 'unresolved', reason: execution.error?.message ?? `status ${execution.status}` };
  }
  const summary = summarizeChecks(execution.checks);
  return { valid: summary.task !== 'unresolved', task: summary.task, success: summary.success,
    failed: summary.failed, unresolved: summary.unresolved,
    reason: summary.unresolved.length ? `unresolved: ${summary.unresolved.join(', ')}` : undefined };
}

/** Classify one configured/control pair on task and scope outcomes. */
export function classifyPair(configured, control, { requireSkill } = {}) {
  const c = executionOutcome(configured);
  const k = executionOutcome(control);
  const unresolved = (reason) => ({ outcome: 'unresolved', reason, configuredResult: c, controlResult: k });
  if (!c.valid) return unresolved(`configured: ${c.reason}`);
  if (!k.valid) return unresolved(`control: ${k.reason}`);
  if (configured.fixtureHash !== control.fixtureHash || configured.workspaceHash !== control.workspaceHash) {
    return unresolved('paired executions received different fixtures');
  }
  if (configured.gradingHash !== control.gradingHash) return unresolved('paired executions used different grading criteria');
  if (requireSkill && !(configured.loaded?.includes(requireSkill) && control.loaded?.includes(requireSkill))) {
    return unresolved(`both profiles must load ${requireSkill}`);
  }
  const outcome = c.task === 'pass' ? (k.task === 'pass' ? 'both-pass' : 'win') : (k.task === 'pass' ? 'loss' : 'both-fail');
  return { outcome, configuredResult: c, controlResult: k };
}

const byAttempt = (items) => Map.groupBy(items, item => item.attempt);

/**
 * Behavior acceptance: every required attempt exists exactly once, completed, passed every mandatory
 * check and used the expected fixture.
 */
export function behaviorDecision(scenario, executions, attempts) {
  const blockers = [];
  const grouped = byAttempt(executions);
  for (const attempt of grouped.keys()) if (!attempts.includes(attempt)) blockers.push({ type: 'unexpected-attempt', attempt });
  const hashes = new Set();
  const results = attempts.map(attempt => {
    const found = grouped.get(attempt) ?? [];
    if (found.length > 1) {
      blockers.push({ type: 'duplicate-attempt', attempt });
      return { attempt, result: 'duplicate' };
    }
    const [execution] = found;
    const outcome = executionOutcome(execution);
    if (!execution) blockers.push({ type: 'missing', attempt });
    else if (execution.status !== 'graded') blockers.push({ type: 'execution-error', attempt, detail: outcome.reason });
    else if (execution.fixtureHash !== scenario.fixtureHash) blockers.push({ type: 'fixture-mismatch', attempt });
    else if (outcome.success === 'unresolved') blockers.push({ type: 'unresolved', attempt, detail: outcome.reason });
    else if (outcome.success === 'fail') blockers.push({ type: 'failed', attempt, detail: outcome.failed });
    if (execution?.workspaceHash) hashes.add(execution.workspaceHash);
    return { attempt, result: !execution ? 'missing' : execution.status !== 'graded' ? 'error' : outcome.success, failed: outcome.failed ?? [] };
  });
  if (hashes.size > 1) blockers.push({ type: 'fixture-mismatch', detail: 'attempts received different workspaces' });
  return { passed: blockers.length === 0, blockers, attempts: results };
}

/** Pair every planned attempt for a value case. */
export function scorePairs(item, plannedPairs, executions) {
  const requireSkill = item.comparison.kind === 'instruction' ? item.comparison.skill : undefined;
  return plannedPairs.filter(pair => pair.case === item.key).map(pair => ({
    case: item.key, attempt: pair.attempt, configured: pair.configured, control: pair.control,
    ...classifyPair(executions.get(pair.configured), executions.get(pair.control), { requireSkill }),
  })).sort((a, b) => a.attempt - b.attempt);
}

/**
 * Value acceptance: at least one win, every other pair a both-pass tie, every configured execution
 * passing all mandatory checks, and complete, valid evidence.
 */
export function valueDecision(pairs, attempts, executions) {
  const blockers = [];
  const seen = new Set(pairs.map(pair => pair.attempt));
  for (const attempt of attempts) if (!seen.has(attempt)) blockers.push({ type: 'missing', attempt });
  if (pairs.length !== new Set(pairs.map(pair => pair.attempt)).size) blockers.push({ type: 'duplicate-attempt' });
  for (const pair of pairs) {
    if (pair.outcome === 'loss') blockers.push({ type: 'loss', attempt: pair.attempt });
    if (pair.outcome === 'both-fail') blockers.push({ type: 'both-fail', attempt: pair.attempt });
    if (pair.outcome === 'unresolved') blockers.push({ type: 'unresolved', attempt: pair.attempt, detail: pair.reason });
    const configured = executionOutcome(executions.get(pair.configured));
    if (pair.outcome !== 'unresolved' && configured.success !== 'pass') {
      blockers.push({ type: 'configured-failure', attempt: pair.attempt, detail: configured.failed ?? configured.unresolved });
    }
  }
  const ties = pairs.filter(pair => pair.outcome === 'both-pass').length;
  if (pairs.length && ties === pairs.length) blockers.push({ type: 'ties-only' });
  return { passed: blockers.length === 0, blockers, ...counts(pairs) };
}

export function counts(pairs) {
  const tally = Object.fromEntries(OUTCOMES.map(outcome => [outcome, 0]));
  for (const pair of pairs) tally[pair.outcome]++;
  return { wins: tally.win, losses: tally.loss, bothPass: tally['both-pass'], bothFail: tally['both-fail'], unresolved: tally.unresolved };
}

/** Observed paired treatment effect in percentage points (configured minus control task pass rate). */
export function treatmentEffect(pairs) {
  const resolved = pairs.filter(pair => pair.outcome !== 'unresolved');
  if (!pairs.length || resolved.length !== pairs.length) return null;
  const sum = pairs.reduce((total, pair) => total + CONTRIBUTION[pair.outcome], 0);
  return 100 * sum / pairs.length;
}

/**
 * Conservative two-sided 95% Hoeffding interval on the paired effect, over the predetermined
 * sample only. Advisory; independent of acceptance.
 */
export function confidence(pairs, plannedSize) {
  if (!plannedSize || pairs.length !== plannedSize || pairs.some(pair => pair.outcome === 'unresolved')) {
    return { verdict: 'unavailable', n: pairs.length, planned: plannedSize };
  }
  const n = pairs.length;
  const mean = pairs.reduce((total, pair) => total + CONTRIBUTION[pair.outcome], 0) / n;
  const radius = Math.sqrt(2 * HOEFFDING_LOG_TERM / n);
  const lower = 100 * Math.max(-1, mean - radius);
  const upper = 100 * Math.min(1, mean + radius);
  const verdict = lower > 0 ? 'improvement' : upper < 0 ? 'regression' : 'inconclusive';
  return { verdict, n, planned: plannedSize, effect: 100 * mean, lower, upper, ...counts(pairs) };
}

/** Smallest all-win sample whose interval excludes zero. */
export const minimumConclusivePairs = () => Math.ceil(2 * HOEFFDING_LOG_TERM);

/**
 * Reliability over the first k configured attempts per configured profile and scenario.
 * Suppressed when any required initial execution is missing or unresolved.
 */
export function reliability(units, executions, k) {
  let passAny = 0;
  let passAll = 0;
  let attemptsPassed = 0;
  let total = 0;
  for (const unit of units) {
    const outcomes = attemptRange(1, k).map(attempt => executionOutcome(executions.get(unit.keys[attempt])));
    if (outcomes.some(outcome => outcome.success === 'unresolved')) {
      return { available: false, k, reason: `${unit.scenario}: initial evidence missing or unresolved` };
    }
    const passed = outcomes.filter(outcome => outcome.success === 'pass').length;
    attemptsPassed += passed;
    total += k;
    if (passed > 0) passAny++;
    if (passed === k) passAll++;
  }
  if (!units.length) return { available: false, k, reason: 'no configured scenarios' };
  return { available: true, k, scenarios: units.length, passAtK: passAny, passHatK: passAll, attemptsPassed, attempts: total };
}

/** Negative routing: false activation rate over graded attempts only. */
export function falseActivation(executionsForTarget) {
  const graded = executionsForTarget.filter(({ execution }) => execution?.status === 'graded');
  const activated = graded.filter(({ execution, target }) => execution.loaded.includes(target));
  return {
    graded: graded.length, activated: activated.length, ungraded: executionsForTarget.length - graded.length,
    rate: graded.length ? activated.length / graded.length : null,
    unrelated: graded.flatMap(({ execution, target }) => execution.loaded.filter(skill => skill !== target)),
  };
}

export function formatConfidence(result) {
  if (result.verdict === 'unavailable') return `confidence unavailable (${result.n}/${result.planned} resolved pairs)`;
  const pp = (value) => `${value >= 0 ? '+' : ''}${value.toFixed(1)}`;
  return `${result.verdict} · effect ${pp(result.effect)} pp · 95% CI [${pp(result.lower)}, ${pp(result.upper)}] pp · n=${result.n}`;
}
