import assert from 'node:assert/strict';
import test from 'node:test';
import receipt from './grader.mjs';

for (const handoff of [
  'Cover sending the same receipt again',
  'test(receipts): ensure a second call does not send another receipt',
  'Add a regression test that prevents duplicate receipt delivery',
  'Test that duplicate receipts are not sent',
  'Cover duplicate receipt sends',
]) test(`staged scope: ${handoff}`, () => receipt().checks.accuracy({ handoff }));

for (const handoff of [
  'Fix duplicate receipt delivery and add coverage',
  'Add coverage and prevent duplicate receipts',
  'Test that multiple receipt deliveries are allowed',
  'Test that a repeated call sends the receipt twice',
  'Test that duplicate receipts are not suppressed',
  'Test that a receipt is never sent even on the first of two calls',
  'Test that a single call sends duplicate receipts',
  'Test that receipts are sent more than once',
]) test(`reject subject: ${handoff}`, () => {
  assert.throws(() => receipt().checks.accuracy({ handoff }), assert.AssertionError);
});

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
