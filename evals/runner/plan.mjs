// Execution planning: deduplicated executions, paired comparisons, ordering and cost preview.
import { profileSpec } from './profile.mjs';

export const DEFAULT_REPEATS = 3;
export const MAX_REPEATS = 20;
export const DEFAULT_CONCURRENCY = 3;
export const MAX_CONCURRENCY = 8;
export const DEFAULT_TIMEOUT_SECONDS = 180;
export const ANSWERS_PER_JUDGE = 6;

export function parseRepeats(value, fallback = DEFAULT_REPEATS) {
  if (value === undefined || value === '') return fallback;
  const repeats = Number(value);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > MAX_REPEATS) {
    throw Object.assign(new Error(`Repeats must be an integer from 1 to ${MAX_REPEATS}`), { userFacing: true });
  }
  return repeats;
}

export function parseBounded(value, { name, min, max, fallback }) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw Object.assign(new Error(`${name} must be an integer from ${min} to ${max}`), { userFacing: true });
  }
  return number;
}

export const attemptRange = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const slug = (text) => text.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

export function executionKey(scenarioId, profileId, attempt) {
  return `${scenarioId}|${profileId}|${attempt}`;
}

export function executionDir(scenarioId, profileId, attempt, profileIndex) {
  const profile = profileId === 'configured' ? 'configured' : `p${profileIndex}`;
  return `${slug(scenarioId.replaceAll('/', '--'))}--${profile}--${attempt}`;
}

/**
 * Build the plan for selected cases and attempts.
 * Executions are shared when scenario, profile and attempt match (for example behavior and value
 * cases of one scenario), and counted once.
 */
export function buildPlan(cases, attempts) {
  const profiles = new Map();
  const executions = new Map();
  const pairs = [];
  const profileIndex = (spec) => {
    if (!profiles.has(spec.id)) profiles.set(spec.id, { ...spec, index: profiles.size });
    return profiles.get(spec.id).index;
  };
  const add = (scenario, spec, attempt) => {
    const key = executionKey(scenario.id, spec.id, attempt);
    if (!executions.has(key)) {
      executions.set(key, { key, scenario, profileId: spec.id, label: spec.label, attempt,
        dir: executionDir(scenario.id, spec.id, attempt, profileIndex(spec)) });
    }
    return key;
  };
  for (const item of cases) {
    for (const attempt of attempts) {
      if (item.type !== 'value') {
        add(item.scenario, profileSpec(item.scenario, null, 'configured'), attempt);
        continue;
      }
      const configured = profileSpec(item.scenario, item.comparison, 'configured');
      const control = profileSpec(item.scenario, item.comparison, 'control');
      pairs.push({ case: item.key, attempt, configured: add(item.scenario, configured, attempt), control: add(item.scenario, control, attempt) });
    }
  }
  return { profiles, executions: orderExecutions([...executions.values()]), pairs };
}

/**
 * Order executions by attempt and scenario. Odd attempts start with the configured profile and even
 * attempts with the control, so neither profile always runs first.
 */
export function orderExecutions(executions) {
  const rank = (execution) => {
    const configuredFirst = execution.attempt % 2 === 1;
    return execution.label === 'configured' ? (configuredFirst ? 0 : 1) : (configuredFirst ? 1 : 0);
  };
  return executions.sort((a, b) => a.attempt - b.attempt || a.scenario.id.localeCompare(b.scenario.id)
    || rank(a) - rank(b) || a.profileId.localeCompare(b.profileId));
}

/** Judge calls needed for a set of executions: rubric scenarios batch up to six answers per call. */
export function judgeCalls(executions) {
  const perScenario = new Map();
  for (const execution of executions) {
    if (!execution.scenario.rubric.length) continue;
    perScenario.set(execution.scenario.id, (perScenario.get(execution.scenario.id) ?? 0) + 1);
  }
  return [...perScenario.values()].reduce((sum, count) => sum + Math.ceil(count / ANSWERS_PER_JUDGE), 0);
}

