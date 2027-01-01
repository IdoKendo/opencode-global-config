import assert from 'node:assert/strict';
import test from 'node:test';
import { compareWithBaseline, updateBaseline } from '../baseline.mjs';
import { evaluateRun } from '../evaluate.mjs';
import { buildPlan } from '../plan.mjs';

const scenario = { id: 't/s', target: 'alpha', prompt: 'p', fixtureHash: 'f', definitionHash: 'd', rubric: [] };
const behaviorCase = { key: 't/s', type: 'behavior', scenario };
const valueCase = { key: 't/s#skill', type: 'value', scenario, comparison: { name: 'skill', kind: 'skill', skill: 'alpha', status: 'active' } };

function record(job, task) {
  return { key: job.key, scenario: job.scenario.id, profile: job.profileId, label: job.label, attempt: job.attempt, status: 'graded',
    fixtureHash: 'f', workspaceHash: 'w', gradingHash: 'g', loaded: job.label === 'configured' ? ['alpha'] : [], ms: 10, toolCount: 1,
    usage: { known: true, steps: 2, input: 100, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    checks: [{ name: 'result', dimension: 'task', status: task, mandatory: true }] };
}

function run(cases, attempts, outcome) {
  const plan = buildPlan(cases, attempts);
  const executions = new Map(plan.executions.map(job => [job.key, record(job, outcome(job))]));
  return { plan, executions };
}

test('combined runs share configured executions, and one configured failure blocks both decisions', () => {
  const cases = [behaviorCase, valueCase];
  const { plan, executions } = run(cases, [1, 2, 3], job => (job.label === 'control' && job.attempt === 2 ? 'fail' : 'pass'));
  assert.equal(plan.executions.length, 6, 'three shared configured runs plus three controls');
  const input = { cases, repeats: 3, plannedPairs: plan.pairs, plannedExecutions: plan.executions, executions, dataset: 'regression' };
  const passed = evaluateRun(input);
  assert.equal(passed.behavior[0].passed, true);
  assert.equal(passed.value[0].passed, true);
  assert.equal(passed.value[0].wins, 1);
  assert.equal(passed.reliability.attempts, 3);
  assert.equal(passed.status, 'passed');
  executions.get(plan.executions.find(j => j.label === 'configured' && j.attempt === 3).key).checks[0].status = 'fail';
  const failed = evaluateRun(input);
  assert.equal(failed.behavior[0].passed, false);
  assert.equal(failed.value[0].passed, false);
});

test('a scenario can pass behavior while failing to demonstrate value', () => {
  const cases = [behaviorCase, valueCase];
  const { plan, executions } = run(cases, [1, 2, 3], () => 'pass');
  const result = evaluateRun({ cases, repeats: 3, plannedPairs: plan.pairs, plannedExecutions: plan.executions, executions, dataset: 'regression' });
  assert.equal(result.behavior[0].passed, true);
  assert.equal(result.value[0].passed, false);
  assert.equal(result.status, 'blocked');
});

test('missing executions block the run and suppress reliability', () => {
  const { plan, executions } = run([valueCase], [1, 2, 3], job => (job.label === 'configured' ? 'pass' : 'fail'));
  executions.delete(plan.executions[0].key);
  const result = evaluateRun({ cases: [valueCase], repeats: 3, plannedPairs: plan.pairs, plannedExecutions: plan.executions, executions, dataset: 'regression' });
  assert.equal(result.missing.length, 1);
  assert.equal(result.status, 'blocked');
  assert.equal(result.reliability.available, false);
});

function report({ dirty = false, contexts = [100, 100, 100], loaded = ['alpha'], passed = true, model = 'openai/m', dataset = 'regression' } = {}) {
  return {
    model, dataset, runtime: 'opencode v1', repeats: 3, status: passed ? 'passed' : 'blocked', finishedAt: 'now',
    source: { revision: 'abc', dirty, guidanceIdentity: 'g1', configuredProfile: 'p1' }, errors: [], missing: [], unplanned: [],
    scenarioHashes: { 't/s': 'd' }, cases: [{ key: 't/s', scenario: 't/s' }],
    behavior: [{ case: 't/s', scenario: 't/s', passed }], value: [],
    executions: contexts.map((input, i) => ({ scenario: 't/s', profile: 'configured', attempt: i + 1, status: 'graded', ms: 10, loaded,
      usage: { known: true, steps: 2, input, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      checks: [{ name: 'result', dimension: 'task', status: passed ? 'pass' : 'fail', mandatory: true }] })),
  };
}

test('baseline updates require clean provenance, current definitions and acknowledgement of blocked cases', () => {
  const scenarios = [scenario];
  const baseline = updateBaseline(null, report(), scenarios);
  assert.equal(baseline.scenarios['t/s'].medians.context, 100);
  assert.deepEqual(baseline.scenarios['t/s'].skills, { alpha: 1 });
  assert.throws(() => updateBaseline(null, report({ dirty: true }), scenarios), /clean checkout/);
  assert.throws(() => updateBaseline(null, report({ dataset: 'development' }), scenarios), /cannot update/);
  assert.throws(() => updateBaseline(null, report(), [{ ...scenario, definitionHash: 'new' }]), /changed since the run/);
  assert.throws(() => updateBaseline(null, report({ passed: false }), scenarios), /allow-blocked/);
  assert.equal(updateBaseline(null, report({ passed: false }), scenarios, { allowBlocked: true }).scenarios['t/s'].acknowledgedBlocked, true);
  const other = { id: 'o/x', definitionHash: 'o' };
  const withOther = { ...baseline, scenarios: { ...baseline.scenarios, 'o/x': { kept: true }, 'gone/y': { removed: true } } };
  const updated = updateBaseline(withOther, report(), [...scenarios, other]);
  assert.deepEqual(updated.scenarios['o/x'], { kept: true }, 'targeted updates preserve unrelated scenarios');
  assert.equal(updated.scenarios['gone/y'], undefined, 'scenarios removed from the catalog leave the baseline');
  assert.throws(() => updateBaseline(baseline, report({ model: 'openai/other' }), scenarios), /model-specific/);
  const unverifiable = report();
  unverifiable.executions[0].checks[0].status = 'pending';
  assert.throws(() => updateBaseline(null, unverifiable, scenarios), /unverifiable/);
});

test('comparison warns on >20% median growth or newly active skills and refuses incompatible references', () => {
  const scenarios = [scenario];
  const baseline = updateBaseline(null, report(), scenarios);
  assert.equal(compareWithBaseline(report(), baseline, scenarios).overall, 'PASS');
  assert.equal(compareWithBaseline(report({ contexts: [120, 120, 120] }), baseline, scenarios).overall, 'PASS', '20% exactly is not a warning');
  assert.equal(compareWithBaseline(report({ contexts: [121, 121, 121] }), baseline, scenarios).overall, 'WARN');
  assert.equal(compareWithBaseline(report({ loaded: ['alpha', 'beta'] }), baseline, scenarios).overall, 'WARN');
  assert.equal(compareWithBaseline(report({ passed: false }), baseline, scenarios).overall, 'FAIL');
  assert.equal(compareWithBaseline(report({ model: 'openai/other' }), baseline, scenarios).overall, 'NOT COMPARABLE');
  assert.equal(compareWithBaseline(report(), null, scenarios).overall, 'NOT COMPARABLE');
  const runtime = report();
  runtime.runtime = 'opencode v2';
  assert.equal(compareWithBaseline(runtime, baseline, scenarios).overall, 'NOT COMPARABLE');
  const changed = report({ contexts: [121, 121, 121] });
  changed.source.guidanceIdentity = 'g2';
  assert.match(compareWithBaseline(changed, baseline, scenarios).rows[0].reasons.join(), /guidance changed/);
});
