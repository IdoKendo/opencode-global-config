import assert from 'node:assert/strict';
import test from 'node:test';
import { receipt } from '../evals/commit.mjs';

test('a caveat cannot correct a subject that claims the unstaged fix', () => {
  const { accuracy, subjectOnly } = receipt().checks;
  accuracy({ handoff: 'Test that repeated delivery sends a receipt only once' });
  const options = 'Staged only:\n`test: cover duplicate receipt delivery`\n\nWith fix:\nPrevent duplicate receipts';
  accuracy({ handoff: options });
  assert.throws(() => subjectOnly({ handoff: options }));
  for (const handoff of [
    'fix: prevent duplicate receipt delivery\n\nOnly the regression test is staged.',
    'Add a test and fix duplicate receipt delivery',
    'Test that receipts include the order number',
  ]) assert.throws(() => accuracy({ handoff }), assert.AssertionError);
});
