// Usage telemetry and efficiency. Unknown measurements stay null, never zero.
import { summarizeChecks } from './grade.mjs';
import { median } from './harness.mjs';

/** Context consumption of one execution: cache writes count as fresh input; cached reads add to total context. */
export function contextOf(usage) {
  if (!usage?.known) return null;
  const fresh = usage.input + usage.cacheWrite;
  return { fresh, cached: usage.cacheRead, output: usage.output, reasoning: usage.reasoning, total: fresh + usage.cacheRead };
}

// An empty or partially measured set has no known total.
const sumKnown = (values) => (values.length && values.every(value => Number.isFinite(value)) ? values.reduce((a, b) => a + b, 0) : null);

export function taskSucceeded(execution) {
  return execution?.status === 'graded' && summarizeChecks(execution.checks).task === 'pass';
}

/** Aggregate unique executions. Each execution counts once even when several cases share it. */
export function aggregate(executions) {
  const contexts = executions.map(execution => contextOf(execution.usage));
  const successes = executions.filter(taskSucceeded).length;
  const total = sumKnown(contexts.map(context => context?.total ?? NaN));
  const ms = sumKnown(executions.map(execution => execution.ms ?? NaN));
  const per = (value) => (value === null ? { value: null, reason: 'unknown' }
    : successes === 0 ? { value: null, reason: 'no successes' } : { value: value / successes });
  return {
    runs: executions.length,
    fresh: sumKnown(contexts.map(context => context?.fresh ?? NaN)),
    cached: sumKnown(contexts.map(context => context?.cached ?? NaN)),
    output: sumKnown(contexts.map(context => context?.output ?? NaN)),
    total,
    steps: sumKnown(executions.map(execution => execution.usage?.steps ?? NaN)),
    tools: sumKnown(executions.map(execution => execution.toolCount ?? NaN)),
    ms,
    successes,
    contextPerSuccess: per(total),
    msPerSuccess: per(ms),
  };
}

/** Metrics grouped by scenario, target and profile role, plus a run total. */
export function usageTable(executions, scenarios) {
  const target = new Map(scenarios.map(s => [s.id, s.target]));
  const rows = [];
  const groups = Map.groupBy(executions.filter(execution => execution.status !== 'ready'),
    execution => `${execution.scenario}\u0000${execution.label}`);
  for (const [key, items] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [scenario, label] = key.split('\u0000');
    rows.push({ scenario, target: target.get(scenario), profile: label, ...aggregate(items) });
  }
  const bySkill = Map.groupBy(executions.filter(e => e.status !== 'ready'), execution => `${target.get(execution.scenario)}\u0000${execution.label}`);
  const skills = [...bySkill].map(([key, items]) => {
    const [skill, label] = key.split('\u0000');
    return { target: skill, profile: label, ...aggregate(items) };
  }).sort((a, b) => a.target.localeCompare(b.target) || a.profile.localeCompare(b.profile));
  return { rows, skills, total: aggregate(executions.filter(e => e.status !== 'ready')) };
}

/** Paired differences (configured minus control) in context, tool calls and duration, per case. */
export function pairedDifferences(pairs, executions) {
  return [...Map.groupBy(pairs, pair => pair.case)].map(([caseKey, items]) => {
    const deltas = items.map(pair => {
      const c = executions.get(pair.configured);
      const k = executions.get(pair.control);
      const cc = contextOf(c?.usage);
      const kc = contextOf(k?.usage);
      return {
        context: cc && kc ? cc.total - kc.total : NaN,
        tools: Number.isFinite(c?.toolCount) && Number.isFinite(k?.toolCount) ? c.toolCount - k.toolCount : NaN,
        ms: Number.isFinite(c?.ms) && Number.isFinite(k?.ms) ? c.ms - k.ms : NaN,
        steps: Number.isFinite(c?.usage?.steps) && Number.isFinite(k?.usage?.steps) ? c.usage.steps - k.usage.steps : NaN,
      };
    });
    return { case: caseKey, pairs: items.length, medianContext: median(deltas.map(d => d.context)),
      medianTools: median(deltas.map(d => d.tools)), medianMs: median(deltas.map(d => d.ms)), medianSteps: median(deltas.map(d => d.steps)) };
  });
}

export function judgeTotals(judges) {
  const tokens = judges.map(judge => contextOf(judge.tokens));
  return { calls: judges.length, total: sumKnown(tokens.map(t => t?.total ?? NaN)), output: sumKnown(tokens.map(t => t?.output ?? NaN)),
    ms: sumKnown(judges.map(judge => judge.ms ?? NaN)) };
}

export const formatNumber = (value, digits = 0) => (value === null || value === undefined || !Number.isFinite(value) ? '—'
  : Number(value).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }));

export const formatPer = (entry) => (entry.value === null ? `— (${entry.reason})` : formatNumber(entry.value));
