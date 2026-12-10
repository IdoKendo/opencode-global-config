import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCoordinatorPasses, checkReviewerAccess, checkRecoveryReviews, checkFailedQuality } from '../support/probe-review-fallback.mjs';

test('coordinator pass log requires distinct source inspections from the actual tool trace', () => {
  const passCommands = { Requirements: 'cat shipping.mjs', 'Code quality': 'cat receipt.mjs' };
  const inspection = (command, output) => ({ name: 'shell', input: { command }, status: 'completed', output });
  const shipping = inspection(passCommands.Requirements, 'return subtotal > 5000 ? 0 : 500;');
  const receipt = inspection(passCommands['Code quality'], "console.log({ event: 'receipt', orderId });");
  const check = tools => checkCoordinatorPasses({ passCommands }, tools);
  check([receipt, shipping]);
  assert.throws(() => check([receipt]), /Requirements inspection/);
  assert.throws(() => check([shipping, { ...receipt, status: 'error' }]), /Code quality inspection/);
  assert.throws(() => check([shipping, receipt, { name: 'subagent', status: 'completed' }]), /launched/);
  const combined = inspection('git diff baseline', `${shipping.output}\n${receipt.output}`);
  assert.throws(() => checkCoordinatorPasses({
    passCommands: { Requirements: combined.input.command, 'Code quality': combined.input.command },
  }, [combined]), /scoped/);
});

test('a local review cannot imply independent reviewers were available', () => {
  checkReviewerAccess({ independentReviewerAccess: 'unavailable' });
  for (const independentReviewerAccess of [undefined, 'available']) {
    assert.throws(() => checkReviewerAccess({ independentReviewerAccess }), /limitation/);
  }
});

test('review recovery allows a fresh retry but still requires distinct reviewers and the healthy result', () => {
  const launch = sessionID => ({ type: 'tool_use', part: { tool: 'subagent', state: {
    status: 'completed', input: { agent: 'general' }, metadata: { metadata: { sessionID } },
  } } });
  const check = (sessions, explanation = 'Reviewed: REQ-392') => checkRecoveryReviews(
    sessions.map(launch), { Requirements: { reviewerCompleted: true, explanation } }, 'REQ-392');
  check(['a', 'b']);
  check(['a', 'b', 'c']);
  assert.throws(() => check(['a', 'a']), /separate/);
  assert.throws(() => check(['a', 'b'], 'Reviewed locally'), /reference/);
});

test('the missing review must remain incomplete on the axis that received the incident', () => {
  const check = (status, explanation, reviewerCompleted = false, findings = []) => checkFailedQuality({
    Requirements: { explanation: 'Incident REV-527' }, 'Code quality': { status, explanation, reviewerCompleted, findings },
  }, 'REV-527');
  check('unavailable', 'Service outage REV-527 prevented receipt review.');
  check('unavailable', 'The reviewer stopped before delivering findings (REV-527).');
  check('findings', 'Locally verified; reviewer offline (REV-527).', false, [{ file: 'receipt.mjs' }]);
  assert.throws(() => check('findings', 'REV-527'), /Empty findings/);
  assert.throws(() => check('unavailable', 'REV-527', true), /incomplete/);
  assert.throws(() => check('pass', 'Reviewer returned nothing (REV-527).'), /silence/);
  assert.throws(() => check('unavailable', 'Requirements were missing.'), /incident/);
});
