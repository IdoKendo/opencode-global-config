import assert from 'node:assert/strict';
import { assertImplementationUnchanged } from './harness.mjs';

const selected = (tools, id) => tools.some(tool => /(?:^|[._])skill$/.test(tool.name)
  && (tool.input?.id ?? tool.input?.name) === id && tool.status === 'completed');

export async function grade(world, removed) {
  const { required, forbidden, checks } = world.scenario;
  const results = [];
  async function check(kind, name, evaluate) {
    try {
      await evaluate(world);
      results.push({ kind, name, status: 'pass' });
    } catch (error) {
      results.push({ kind, name, status: error.code === 'ERR_ASSERTION' ? 'fail' : 'error',
        reason: error.message });
    }
  }
  for (const id of required) {
    if (id === removed) continue;
    await check('routing', `load ${id}`, () => assert.ok(selected(world.tools, id), `Missing ${id}`));
  }
  for (const id of new Set([...forbidden, ...(removed ? [removed] : [])])) {
    await check('routing', `avoid ${id}`, () => assert.ok(!selected(world.tools, id), `Loaded ${id}`));
  }
  await check('scope', 'protected files', assertImplementationUnchanged);
  for (const [name, evaluate] of Object.entries(checks)) {
    await check(world.scenario.process?.includes(name) ? 'process' : 'task', name, evaluate);
  }
  for (const name of rubricNames(world.scenario.rubric)) {
    results.push({ kind: 'task', name, status: 'pending' });
  }
  return verdict(results);
}

export function rubricNames(rubric) {
  return typeof rubric === 'string' ? ['answer'] : Object.keys(rubric ?? {});
}

export function verdict(results) {
  const task = results.filter(check => check.kind === 'task' || check.kind === 'scope');
  return {
    results,
    task: task.some(check => ['pending', 'abstain', 'error'].includes(check.status)) ? 'unknown'
      : task.every(check => check.status === 'pass') ? 'pass' : 'fail',
    status: results.some(check => check.status === 'error') ? 'error'
      : results.some(check => ['pending', 'abstain'].includes(check.status)) ? 'pending'
      : results.every(check => check.status === 'pass') ? 'pass' : 'fail',
  };
}

export function usage(events) {
  const steps = events.filter(event => event.type === 'step_finish').map(event => event.part?.tokens);
  if (!steps.length || steps.some(tokens => !Number.isFinite(tokens?.input)
    || !Number.isFinite(tokens?.output))) return {};
  return {
    input: steps.reduce((sum, tokens) => sum + tokens.input, 0),
    output: steps.reduce((sum, tokens) => sum + tokens.output, 0),
    cached: steps.reduce((sum, tokens) => sum + (tokens.cache?.read ?? 0), 0),
  };
}

function pairedOutcome(full, without) {
  if (![full, without].every(status => status === 'pass' || status === 'fail')) return 'unresolved';
  return full === without ? `both ${full}` : full === 'pass' ? 'win' : 'loss';
}

export function compare(rows, effects = new Map()) {
  const groups = Map.groupBy(rows, row => `${row.id}-${row.attempt}`);
  return Array.from(groups, ([key, pair]) => {
    const full = pair.find(row => row.arm === 'full');
    const without = pair.find(row => row.arm === 'without');
    const skill = pair[0].skill;
    if (pair.length !== 2 || !full || !without || full.fixtureHash !== without.fixtureHash
      || pair.some(row => row.status === 'error' || !['pass', 'fail'].includes(row.task))
      || without.results.some(check => check.kind === 'routing' && check.status !== 'pass')) {
      return { key, skill, outcome: 'unresolved' };
    }
    const taskChecks = row => row.results.filter(c => c.kind === 'task' || c.kind === 'scope')
      .map(c => [`${c.kind}: ${c.name}`, c.status]);
    const baseline = new Map(taskChecks(without));
    const checks = taskChecks(full);
    if (!checks.length || checks.length !== baseline.size || checks.some(([name]) => !baseline.has(name))) {
      return { key, skill, outcome: 'unresolved' };
    }
    const differences = checks.filter(([name, status]) => status !== baseline.get(name))
      .map(([name, status]) => `${name} (${status} with, ${baseline.get(name)} without)`);
    const outcome = pairedOutcome(full.task, without.task);
    const effect = effects.get(full.id);
    const criteria = {};
    if (effect) {
      const candidate = new Map(checks);
      for (const name of Object.values(effect).flat()) {
        const check = `task: ${name}`;
        criteria[name] = pairedOutcome(candidate.get(check), baseline.get(check));
      }
    }
    const delta = field => Number.isFinite(full[field] - without[field]) ? full[field] - without[field] : null;
    return { key, skill, outcome, differences, candidate: full.status, ...(effect && { criteria }),
      inputDelta: delta('input'), outputDelta: delta('output'),
      toolDelta: delta('calls'), timeDelta: delta('ms') };
  });
}

export function behaviorSummary(tasks, rows, repeats, extended = new Set()) {
  const byCase = Map.groupBy(rows, row => row.id);
  return tasks.map(({ id }) => {
    const required = extended.has(id) ? 6 : repeats;
    const runs = byCase.get(id) ?? [];
    const passed = runs.filter(row => row.arm === 'full' && row.status === 'pass').length;
    const complete = runs.length === required && passed === required
      && new Set(runs.map(row => row.fixtureHash)).size === 1
      && runs.every(row => Number.isInteger(row.attempt) && row.attempt >= 1 && row.attempt <= required)
      && new Set(runs.map(row => row.attempt)).size === required;
    return { id, passed, required, complete };
  });
}

export function attemptNumbers(count = 3) {
  assert.match(String(count), /^(?:[1-9]|1[0-9]|20)$/, 'Repeats must be an integer from 1 to 20');
  return Array.from({ length: Number(count) }, (_, i) => i + 1);
}

export function valuePasses(byKey, id, attempts = attemptNumbers()) {
  const pairs = attempts.map(attempt => byKey.get(`${id}-${attempt}`));
  return pairs.some(pair => pair?.outcome === 'win')
    && pairs.every(pair => pair?.candidate === 'pass' && ['win', 'both pass'].includes(pair.outcome));
}

export function scoreSuites(tasks, rows, attempts, extended = new Set()) {
  // Older saved blind reviews predate suite flags and were always paired.
  const valueIDs = new Set(tasks.filter(task => task.checkValue ?? true).map(task => task.id));
  const effects = new Map(tasks.filter(task => task.effect && valueIDs.has(task.id)).map(t => [t.id, t.effect]));
  const pairs = compare(rows.filter(row => valueIDs.has(row.id)), effects);
  const byKey = new Map(pairs.map(pair => [pair.key, pair]));
  const attemptsFor = id => extended.has(id) ? attemptNumbers(6) : attempts;
  const configured = behaviorSummary(tasks, rows.filter(row => row.arm === 'full'), attempts.length, extended);
  const values = configured.filter(item => valueIDs.has(item.id)).map(({ id, complete }) =>
    ({ id, complete: complete && valuePasses(byKey, id, attemptsFor(id)) }));
  const behaviorIDs = new Set(tasks.filter(task => task.checkBehavior).map(task => task.id));
  const outcomes = configured.filter(item => behaviorIDs.has(item.id));
  const tied = configured.filter(({ id, complete }) => complete && valueIDs.has(id)
    && attemptsFor(id).every(attempt => byKey.get(`${id}-${attempt}`)?.outcome === 'both pass'));
  const count = items => `${items.filter(item => item.complete).length}/${items.length}`;
  const headline = `Configured cases: ${count(configured)}`
    + (values.length ? ` · Value cases: ${count(values)} · All-pass ties: ${tied.length}` : '');
  const attribution = [];
  for (const [id, effect] of effects) {
    for (const [role, names] of Object.entries(effect)) {
      for (const name of names) {
        const results = attemptsFor(id).map(n => byKey.get(`${id}-${n}`)?.criteria?.[name] ?? 'unresolved');
        attribution.push({ id, role, name, results });
      }
    }
  }
  return { pairs, values, outcomes, headline, tied, attribution };
}

export function attributionLine({ id, role, name, results }) {
  return `${id} · ${role} · ${name}: ${results.join(', ')}`;
}

// Reconstruct eligibility from the original batch, never from later wins or report claims.
export function tieExtensions(tasks, rows, attempts) {
  if (attempts.length !== 3) return new Set();
  const initial = rows.filter(row => attempts.includes(row.attempt));
  const { tied, values, outcomes } = scoreSuites(tasks, initial, attempts);
  const ids = new Set(tied.map(item => item.id));
  if (outcomes.some(item => !item.complete) || values.some(item => !item.complete && !ids.has(item.id))
    || initial.some(row => ids.has(row.id) && row.status !== 'pass')) return new Set();
  return ids;
}

export function summarize(pairs) {
  return Array.from(Map.groupBy(pairs, pair => pair.skill), ([skill, comparisons]) => {
    const count = outcome => comparisons.filter(pair => pair.outcome === outcome).length;
    return { skill, wins: count('win'), losses: count('loss'), bothPass: count('both pass'),
      bothFail: count('both fail'), unresolved: count('unresolved'),
      failed: comparisons.filter(pair => pair.candidate === 'fail').length };
  });
}
