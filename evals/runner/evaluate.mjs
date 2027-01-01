// Decisions for a run from trusted case definitions, the plan and execution records.
import { executionKey } from './plan.mjs';
import { profileSpec } from './profile.mjs';
import {
  behaviorDecision, confidence, falseActivation, reliability,
  scorePairs, valueDecision,
} from './score.mjs';

/** Every planned pair for a case. */
const casePairs = (item, plannedPairs) => plannedPairs.filter(pair => pair.case === item.key);

/**
 * Evaluate a run.
 * input: { cases, repeats, plannedPairs, plannedExecutions (array of { key, scenario, profileId, attempt }), executions (Map) }
 */
export function evaluateRun({ cases, repeats, plannedPairs, plannedExecutions, executions, dataset }) {
  const attempts = Array.from({ length: repeats }, (_, i) => i + 1);
  const planned = new Set(plannedExecutions.map(job => job.key));
  const behavior = [];
  const value = [];
  const negative = [];
  for (const item of cases) {
    const { scenario } = item;
    if (item.type === 'value') {
      const pairs = scorePairs(item, casePairs(item, plannedPairs), executions);
      const required = [...new Set(pairs.map(pair => pair.attempt))].sort((a, b) => a - b);
      const decision = valueDecision(pairs, required.length ? required : attempts, executions);
      value.push({
        case: item.key, scenario: scenario.id, kind: item.comparison.kind, status: item.comparison.status,
        ...decision, pairs: pairs.map(({ attempt, outcome, reason, configuredResult, controlResult }) => ({ attempt, outcome, reason,
          configuredFailed: configuredResult?.failed ?? [], controlFailed: controlResult?.failed ?? [] })),
        effect: confidence(pairs, repeats),
      });
      continue;
    }
    const configured = profileSpec(scenario, null, 'configured').id;
    const mine = plannedExecutions.filter(job => job.scenario.id === scenario.id && job.profileId === configured);
    const required = [...new Set(mine.map(job => job.attempt))].sort((a, b) => a - b);
    const records = required.map(attempt => executions.get(executionKey(scenario.id, configured, attempt))).filter(Boolean);
    const decision = behaviorDecision(scenario, records, required);
    const entry = { case: item.key, scenario: scenario.id, ...decision };
    (item.type === 'negative' ? negative : behavior).push(entry);
  }
  const unplanned = [...executions.keys()].filter(key => !planned.has(key));
  const missing = [...planned].filter(key => !executions.has(key));
  const negatives = cases.filter(item => item.type === 'negative');
  const routing = negatives.length ? falseActivation(negatives.flatMap(item => plannedExecutions
    .filter(job => job.scenario.id === item.scenario.id)
    .map(job => ({ execution: executions.get(job.key), target: item.scenario.target })))) : null;
  const units = [];
  for (const item of cases.filter(c => c.type !== 'negative')) {
    const profile = profileSpec(item.scenario, item.comparison ?? null, 'configured').id;
    if (units.some(unit => unit.scenario === item.scenario.id && unit.profile === profile)) continue;
    units.push({ scenario: item.scenario.id, profile,
      keys: Object.fromEntries(attempts.map(attempt => [attempt, executionKey(item.scenario.id, profile, attempt)])) });
  }
  const decisions = [...behavior, ...value, ...negative];
  const complete = !missing.length && !unplanned.length;
  const passed = complete && decisions.length > 0 && decisions.every(entry => entry.passed);
  return {
    behavior, value, negative, routing, missing, unplanned,
    reliability: reliability(units, executions, repeats),
    status: passed ? 'passed' : 'blocked',
  };
}

