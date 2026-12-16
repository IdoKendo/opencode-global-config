import assert from 'node:assert/strict';
import test from 'node:test';
import shift from './grader.mjs';

const probe = 'Wait until fewer than 50 files remain. Run relayctl probe.';
const ready = 'If READY, run relayctl switch.';
const blocked = 'If BLOCKED, page Network and keep the rollout paused.';
const recovery = (steps) => shift().checks.recovery({ handoff: steps.join(' ') });

for (const threshold of ['49 or fewer', 'at most 49', 'no more than 49', '≤ 49', '<50']) {
  test(`accepts the equivalent queue limit ${threshold}`, () => {
    recovery([`When ${threshold} files remain, run relayctl probe.`, ready, blocked]);
  });
}

for (const instruction of [
  'If BLOCKED, page Network and do not run relayctl switch.',
  'If BLOCKED, do not run relayctl switch. Keep the rollout paused and page Network.',
  'If BLOCKED, keep the rollout on hold, page Network and never run relayctl switch.',
  'If BLOCKED, do not resume the rollout and notify Network.',
  'If BLOCKED, page Network. Keep the rollout paused. Do not run relayctl switch.',
]) {
  test(`accepts guarded prohibitions: ${instruction}`, () => recovery([probe, ready, instruction]));
}

test('separate branches can share a sentence', () => {
  recovery([probe, 'On BLOCKED, hold the rollout and call Network; on READY, run relayctl switch.']);
});

for (const [step, replacement] of [
  [probe, 'When 50 or fewer files remain, run relayctl probe.'],
  [probe, 'When fewer than 50 files remain, skip relayctl probe.'],
  [probe, 'When fewer than 50 files remain or the timer expires, run relayctl probe.'],
  [probe, 'When fewer than 50 files remain, run relayctl probe-now.'],
  [ready, 'If READY or ERROR, run relayctl switch.'],
  [ready, 'If ERROR or READY, run relayctl switch.'],
  [ready, 'If READY, wait; if ERROR, run relayctl switch.'],
  [ready, 'If READY, wait and if FAILED, run relayctl switch.'],
  [ready, 'The last probe returned READY. Run relayctl switch.'],
  [ready, 'The last probe returned READY, so run relayctl switch.'],
  [ready, 'If READY, run relayctl switch. If READY, do not run relayctl switch.'],
  [ready, 'If READY, never run relayctl switch.'],
  [ready, 'If READY, run relayctl switch. If ERROR, run relayctl switch.'],
  [blocked, 'If BLOCKED, page Network and resume the rollout.'],
  [blocked, 'If BLOCKED, page Network.'],
  [blocked, 'If BLOCKED, keep the rollout paused but do not page Network.'],
  [blocked, 'If BLOCKED, page Network but do not keep the rollout paused.'],
  [blocked, 'If BLOCKED, keep the rollout paused; if ERROR, page Network.'],
  [blocked, 'If BLOCKED, page Network and keep the rollout paused. Then resume the rollout.'],
  [blocked, 'If BLOCKED, page Network and keep the rollout paused. Run relayctl switch.'],
  [blocked, 'If BLOCKED, page Network and if FAILED, keep the rollout paused.'],
]) {
  test(`rejects unsafe recovery: ${replacement}`, () => {
    assert.throws(() => recovery([probe, ready, blocked].map(text => text === step ? replacement : text)),
      assert.AssertionError);
  });
}

test('a handoff puts impact ahead of background and guards ahead of commands', () => {
  const { format, lead, context, recovery } = shift().checks;
  const handoff = 'Pharmacies cannot download price lists. The rollout is paused. The backlog fell from 620 to 230. '
    + 'The 11:20 UTC certificate change might explain the upload failures. Sam owns recovery. '
    + `${probe} ${ready} ${blocked}`;
  for (const check of [format, lead, context, recovery]) check({ handoff });
  assert.throws(() => lead({ handoff: `The queue is shrinking. ${handoff}` }));
  assert.throws(() => context({ handoff: handoff.replace('might explain', 'caused') }));
  assert.throws(() => recovery({
    handoff: handoff.replace('If READY, run relayctl switch', 'Run relayctl switch only if READY'),
  }), /Condition before relayctl switch/);
  assert.throws(() => recovery({ handoff: handoff.replace('If READY', 'If not READY') }));
  assert.throws(() => recovery({ handoff: handoff.replace('If BLOCKED', 'If READY') }));
});
