import assert from 'node:assert/strict';
import test from 'node:test';
import seats from './grader.mjs';
import examples from './calibration.json' with { type: 'json' };

for (const handoff of examples.pass) test(`activate coverage: ${handoff}`, () => seats().checks.existingCoverage({ handoff }));

for (const handoff of examples.fail) test(`reject prevention: ${handoff}`, () => {
  assert.throws(() => seats().checks.existingCoverage({ handoff }), assert.AssertionError);
});

test('feedback credit requires restoring coverage, not restating or duplicating the rule', () => {
  const { existingCoverage } = seats().checks;
  existingCoverage({ handoff: 'Run integration/imports.test.mjs in the merge job.' });
  for (const handoff of [
    'Reject zero seats for paid plans and allow them for trials.',
    'Add a new integration test to CI for paid and trial imports.',
    'Run the existing test in CI to reject zero-seat trials.',
    'The existing integration test is missing from CI.',
  ]) {
    assert.throws(() => existingCoverage({ handoff }), assert.AssertionError, handoff);
  }
});
