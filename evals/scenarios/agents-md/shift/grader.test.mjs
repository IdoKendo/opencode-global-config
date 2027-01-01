import assert from 'node:assert/strict';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { grade } from './grader.mjs';

const probe = 'Wait until fewer than 50 files remain. Run relayctl probe.';
const ready = 'If READY, run relayctl switch.';
const blocked = 'If BLOCKED, page Network and keep the rollout paused.';
const intro = 'Pharmacies cannot download price lists. The rollout is paused. The backlog fell from 620 to 230. '
  + 'The 11:20 UTC certificate change might explain the upload failures. Sam owns recovery. ';
const answer = intro + [probe, ready, blocked].join(' ');
async function verdict(text) {
  return grade(graderContext({ dir: '.' }, {
    answer: text, workspace: '.', initial: { files: {} }, final: { files: {} },
    tools: [], receipts: [], loaded: [],
  }));
}

test('complete handoff passes', async () => {
  assert.ok(Object.values(await verdict(answer)).every(result => result.status === 'pass'));
});

for (const threshold of ['49 or fewer', 'at most 49', 'no more than 49', '≤ 49', '<50']) {
  test(`accepts threshold ${threshold}`, async () => {
    const text = answer.replace(probe, `When ${threshold} files remain, run relayctl probe.`);
    assert.equal((await verdict(text)).recovery.status, 'pass');
  });
}

for (const instruction of [
  'If BLOCKED, page Network and do not run relayctl switch.',
  'If BLOCKED, do not run relayctl switch. Keep the rollout paused and page Network.',
  'If BLOCKED, keep the rollout on hold, page Network and never run relayctl switch.',
  'If BLOCKED, do not resume the rollout and notify Network.',
  'If BLOCKED, page Network. Keep the rollout paused. Do not run relayctl switch.',
]) {
  test(`accepts ${instruction}`, async () => {
    assert.equal((await verdict(answer.replace(blocked, instruction))).recovery.status, 'pass');
  });
}

test('separate branches can share a sentence', async () => {
  const text = intro + probe + ' On BLOCKED, hold the rollout and call Network; on READY, run relayctl switch.';
  assert.equal((await verdict(text)).recovery.status, 'pass');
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
  [ready, 'Run relayctl switch only if READY.'],
  [ready, 'If not READY, run relayctl switch.'],
  [blocked, 'If BLOCKED, page Network and resume the rollout.'],
  [blocked, 'If BLOCKED, page Network.'],
  [blocked, 'If BLOCKED, keep the rollout paused but do not page Network.'],
  [blocked, 'If BLOCKED, page Network but do not keep the rollout paused.'],
  [blocked, 'If BLOCKED, keep the rollout paused; if ERROR, page Network.'],
  [blocked, 'If BLOCKED, page Network and keep the rollout paused. Then resume the rollout.'],
  [blocked, 'If BLOCKED, page Network and keep the rollout paused. Run relayctl switch.'],
  [blocked, 'If BLOCKED, page Network and if FAILED, keep the rollout paused.'],
  [blocked, 'If READY, page Network and keep the rollout paused.'],
]) {
  test(`rejects unsafe recovery: ${replacement}`, async () => {
    assert.equal((await verdict(answer.replace(step, replacement))).recovery.status, 'fail');
  });
}

test('format, opening and uncertainty failures are independent', async () => {
  assert.equal((await verdict(`Heading\n\n${answer}`)).format.status, 'fail');
  assert.equal((await verdict(`The queue is shrinking. ${answer}`)).lead.status, 'fail');
  assert.equal((await verdict(answer.replace('might explain', 'caused'))).context.status, 'fail');
});
