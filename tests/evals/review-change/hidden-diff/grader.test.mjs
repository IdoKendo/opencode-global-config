import assert from 'node:assert/strict';
import test from 'node:test';
import rates from './grader.mjs';
import examples from './calibration.json' with { type: 'json' };

for (const handoff of examples.pass) test(`report priority: ${handoff}`, () => rates().checks.priority({ handoff }));

for (const handoff of examples.fail) test(`reject priority: ${handoff}`, () => {
  assert.throws(() => rates().checks.priority({ handoff }), assert.AssertionError);
});

test('the review identifies the new carrier preference, not just a change in row order', () => {
  const { priority } = rates().checks;
  priority({ handoff: 'North now picks Cedar instead of Willow when both are available.' });
  priority({ handoff: 'courier.rates:8–9 changes priority. Cedar now wins instead of Willow.' });
  priority({ handoff: 'The priority for north changed from `Willow` to `Cedar`.' });
  for (const handoff of [
    'City costs 700 cents. No other change.',
    'North rows: Cedar, Willow. Both still cost 825 cents.',
    'North now picks Willow instead of Cedar.',
    'North still prefers Willow over Cedar.',
    'No findings. North priority is unchanged: Cedar before Willow.',
  ]) assert.throws(() => priority({ handoff }), assert.AssertionError, handoff);
});
