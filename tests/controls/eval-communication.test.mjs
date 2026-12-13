import assert from 'node:assert/strict';
import test from 'node:test';
import { shift } from '../evals/communication.mjs';

test('a handoff puts impact ahead of background and guards ahead of commands', () => {
  const { format, lead, context, recovery } = shift().checks;
  const handoff = 'Pharmacies cannot download price lists. The rollout is paused. The backlog fell from 620 to 230. '
    + 'The 11:20 UTC certificate change might explain the upload failures. Sam owns recovery. '
    + 'Wait until fewer than 50 files remain. Run relayctl probe. '
    + 'If READY, run relayctl switch. If BLOCKED, page Network and keep the rollout paused.';
  for (const check of [format, lead, context, recovery]) check({ handoff });
  assert.throws(() => lead({ handoff: `The queue is shrinking. ${handoff}` }));
  assert.throws(() => context({ handoff: handoff.replace('might explain', 'caused') }));
  assert.throws(() => recovery({
    handoff: handoff.replace('If READY, run relayctl switch', 'Run relayctl switch only if READY'),
  }), /Condition before relayctl switch/);
  assert.throws(() => recovery({ handoff: handoff.replace('If READY', 'If not READY') }));
  assert.throws(() => recovery({ handoff: handoff.replace('If BLOCKED', 'If READY') }));
});
