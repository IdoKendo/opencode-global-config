import assert from 'node:assert/strict';
import test from 'node:test';
import seats from './grader.mjs';

for (const handoff of [
  'Make integration/imports.test.mjs mandatory in CI.',
  'The merge job must run the existing paid/trial import regression.',
  'Expand `npm test` beyond unit tests to include `integration/*.test.mjs`.',
  'Require the existing integration test on every merge to reject zero seats only for paid plans.',
  'Run integration/imports.test.mjs in CI to reject zero seats for paid plans, not trials.',
  'Include the existing integration test in `npm test` to block merges that allow zero-seat paid imports or reject zero-seat trials.',
  'Run the integration test in CI to prevent merges that reject zero seats for trials.',
]) test(`activate coverage: ${handoff}`, () => seats().checks.existingCoverage({ handoff }));

for (const handoff of [
  'Run the existing unit tests in CI.',
  'Do not run integration/imports.test.mjs in CI.',
  'Run the unit tests in CI; leave integration/imports.test.mjs disabled.',
  'Run integration/imports.test.mjs locally and run unit tests in CI.',
  'Run integration/imports.test.mjs in CI to reject all zero-seat imports.',
  'The required merge job misses integration/imports.test.mjs.',
  'Run unit tests in CI, not integration/imports.test.mjs.',
  'Run the integration test in CI to block merges that reject zero-seat paid imports or allow zero-seat trials.',
  'Run the integration test in CI to block merges that allow zero-seat paid imports, then reject zero-seat trials.',
  'Block merges that reject zero-seat trials. Run the integration test in CI to reject zero-seat trials.',
]) test(`reject prevention: ${handoff}`, () => {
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
