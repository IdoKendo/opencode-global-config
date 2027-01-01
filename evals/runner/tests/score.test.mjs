import assert from 'node:assert/strict';
import test from 'node:test';
import {
  behaviorDecision, classifyPair, confidence, falseActivation, minimumConclusivePairs,
  reliability, treatmentEffect, valueDecision,
} from '../score.mjs';

const check = (name, status, dimension = 'task', mandatory = true) => ({ name, status, dimension, mandatory });
const execution = (key, statuses, extra = {}) => ({
  key, status: 'graded', fixtureHash: 'f', workspaceHash: 'w', gradingHash: 'g', loaded: [], ...extra,
  checks: Object.entries(statuses).map(([name, status]) => (Array.isArray(status) ? check(name, ...status) : check(name, status))),
});
const pass = (key, extra) => execution(key, { result: 'pass' }, extra);
const fail = (key, extra) => execution(key, { result: 'fail' }, extra);

test('the paired outcome table classifies on task and scope only', () => {
  assert.equal(classifyPair(pass('c'), fail('k')).outcome, 'win');
  assert.equal(classifyPair(fail('c'), pass('k')).outcome, 'loss');
  assert.equal(classifyPair(pass('c'), pass('k')).outcome, 'both-pass');
  assert.equal(classifyPair(fail('c'), fail('k')).outcome, 'both-fail');
  const routingOnly = execution('c', { result: 'pass', 'load skill': ['fail', 'routing'] });
  assert.equal(classifyPair(routingOnly, fail('k')).outcome, 'win', 'routing differences never inflate task value');
});

test('invalid, incomplete, mismatched or skill-skipping pairs are unresolved', () => {
  assert.equal(classifyPair(undefined, pass('k')).outcome, 'unresolved');
  assert.equal(classifyPair(pass('c'), { status: 'error', error: { message: 'timeout' } }).outcome, 'unresolved');
  assert.equal(classifyPair(execution('c', { result: 'pending' }), pass('k')).outcome, 'unresolved');
  assert.equal(classifyPair(pass('c'), pass('k', { workspaceHash: 'other' })).outcome, 'unresolved');
  assert.equal(classifyPair(pass('c'), pass('k', { gradingHash: 'other' })).outcome, 'unresolved');
  assert.equal(classifyPair(pass('c', { loaded: ['x'] }), fail('k'), { requireSkill: 'x' }).outcome, 'unresolved');
  assert.equal(classifyPair(pass('c', { loaded: ['x'] }), fail('k', { loaded: ['x'] }), { requireSkill: 'x' }).outcome, 'win');
});

function decide(outcomes, configuredOverrides = {}) {
  const executions = new Map();
  const pairs = outcomes.map((outcome, i) => {
    const attempt = i + 1;
    const configured = configuredOverrides[attempt] ?? (['win', 'both-pass'].includes(outcome) ? pass(`c${attempt}`) : fail(`c${attempt}`));
    executions.set(`c${attempt}`, configured);
    return { attempt, outcome, configured: `c${attempt}`, control: `k${attempt}` };
  });
  return valueDecision(pairs, outcomes.map((_, i) => i + 1), executions);
}

test('value acceptance requires a win and otherwise only both-pass ties', () => {
  assert.equal(decide(['win', 'both-pass', 'both-pass']).passed, true);
  assert.equal(decide(['win', 'win', 'win']).passed, true);
  for (const blocked of [['win', 'loss', 'both-pass'], ['win', 'both-fail', 'both-pass'], ['win', 'unresolved', 'both-pass']]) {
    assert.equal(decide(blocked).passed, false, blocked.join());
  }
  const ties = decide(['both-pass', 'both-pass', 'both-pass']);
  assert.deepEqual(ties.blockers.map(b => b.type), ['ties-only']);
});

test('a configured routing failure blocks value even when the task wins', () => {
  const routing = execution('c1', { result: 'pass', 'load skill': ['fail', 'routing'] });
  const decision = decide(['win', 'both-pass', 'both-pass'], { 1: routing });
  assert.deepEqual(decision.blockers.map(b => b.type), ['configured-failure']);
});

test('missing or duplicate attempts block value acceptance', () => {
  const executions = new Map([['c1', pass('c1')]]);
  const missing = valueDecision([{ attempt: 1, outcome: 'win', configured: 'c1' }], [1, 2, 3], executions);
  assert.deepEqual(missing.blockers.map(b => b.type), ['missing', 'missing']);
  const duplicate = valueDecision([{ attempt: 1, outcome: 'win', configured: 'c1' }, { attempt: 1, outcome: 'win', configured: 'c1' }], [1], executions);
  assert.ok(duplicate.blockers.some(b => b.type === 'duplicate-attempt'));
});

test('behavior acceptance is strict about attempts, fixtures and checks', () => {
  const scenario = { fixtureHash: 'f' };
  const runs = [1, 2, 3].map(attempt => ({ ...pass(`a${attempt}`), attempt }));
  assert.equal(behaviorDecision(scenario, runs, [1, 2, 3]).passed, true);
  assert.equal(behaviorDecision(scenario, runs.slice(0, 2), [1, 2, 3]).blockers[0].type, 'missing');
  assert.ok(behaviorDecision(scenario, [...runs, { ...runs[0] }], [1, 2, 3]).blockers.some(b => b.type === 'duplicate-attempt'));
  assert.ok(behaviorDecision(scenario, [...runs.slice(0, 2), { ...runs[2], fixtureHash: 'x' }], [1, 2, 3]).blockers.some(b => b.type === 'fixture-mismatch'));
  assert.ok(behaviorDecision(scenario, [...runs.slice(0, 2), { ...fail('a3'), attempt: 3 }], [1, 2, 3]).blockers.some(b => b.type === 'failed'));
  const optional = { ...execution('a3', { result: 'pass', tone: ['fail', 'task', false] }), attempt: 3 };
  assert.equal(behaviorDecision(scenario, [...runs.slice(0, 2), optional], [1, 2, 3]).passed, true, 'optional checks never block');
});

test('treatment effect and Hoeffding interval follow the documented formulas', () => {
  const pairs = (...outcomes) => outcomes.map((outcome, i) => ({ attempt: i + 1, outcome }));
  assert.equal(treatmentEffect(pairs('win', 'both-pass', 'both-pass')).toFixed(1), '33.3');
  const three = confidence(pairs('win', 'win', 'win'), 3);
  assert.equal(three.verdict, 'inconclusive', 'three wins cannot establish direction');
  assert.equal(three.upper, 100);
  assert.ok(Math.abs(three.lower - 100 * (1 - Math.sqrt(2 * Math.log(40) / 3))) < 1e-9);
  assert.equal(minimumConclusivePairs(), 8);
  assert.equal(confidence(pairs(...Array(8).fill('win')), 8).verdict, 'improvement');
  assert.equal(confidence(pairs(...Array(7).fill('win')), 7).verdict, 'inconclusive');
  assert.equal(confidence(pairs(...Array(8).fill('loss')), 8).verdict, 'regression');
  assert.equal(confidence(pairs('win', 'unresolved', 'win'), 3).verdict, 'unavailable');
  assert.equal(confidence(pairs('win', 'win'), 3).verdict, 'unavailable', 'a missing pair suppresses the interval');
});

test('reliability uses the first k configured attempts and suppresses incomplete evidence', () => {
  const executions = new Map([['a1', pass('a1')], ['a2', fail('a2')], ['a3', pass('a3')], ['b1', pass('b1')], ['b2', pass('b2')], ['b3', pass('b3')]]);
  const units = [{ scenario: 'a', keys: { 1: 'a1', 2: 'a2', 3: 'a3' } }, { scenario: 'b', keys: { 1: 'b1', 2: 'b2', 3: 'b3' } }];
  assert.deepEqual(reliability(units, executions, 3), { available: true, k: 3, scenarios: 2, passAtK: 2, passHatK: 1, attemptsPassed: 5, attempts: 6 });
  executions.delete('b3');
  assert.equal(reliability(units, executions, 3).available, false);
});

test('false activation counts graded attempts only and reports ungraded ones separately', () => {
  const result = falseActivation([
    { target: 't', execution: { status: 'graded', loaded: ['t'] } },
    { target: 't', execution: { status: 'graded', loaded: ['other'] } },
    { target: 't', execution: { status: 'error' } },
  ]);
  assert.deepEqual({ ...result, unrelated: result.unrelated }, { graded: 2, activated: 1, ungraded: 1, rate: 0.5, unrelated: ['other'] });
  assert.equal(falseActivation([]).rate, null);
});
