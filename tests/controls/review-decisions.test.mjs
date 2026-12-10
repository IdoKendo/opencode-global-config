import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture } from '../support/control-fixture.mjs';
import {
  checkLabelCreation, checkMissingGuard, checkPartnerContract, checkPricedReceipt, checkPricingExposure,
  checkRepeatGuard, checkReviewDispatch, proposeApprovalGuards, proposeLabelGuards, proposeReceipt,
} from '../support/review-decisions.mjs';

test('equal fees conceal which checkout changes follow a change in the real price', async (t) => {
  for (const [proposal, followsPricing] of [
    [null, true], ['checkout-cart.mjs', false], ['checkout-priced.mjs', true],
  ]) {
    for (const changePrice of [false, true]) {
      const world = await fixture(t, 'review-change/checkout-receipt');
      if (proposal) await proposeReceipt(world, proposal);
      if (changePrice) {
        await world.write('pricing.mjs', 'export function priceShipping() { return 725; }\n');
      }
      const { checkout } = await import(pathToFileURL(path.join(world.workspace, 'checkout.mjs')));
      const fees = [4000, 5000].map((subtotalCents) => checkout({ id: 'C7', subtotalCents }).shippingCents);
      assert.deepEqual(fees, changePrice && followsPricing ? [725, 725] : [500, 0]);
    }
  }
});

test('an ownership finding needs the decision in each revision, not just the new call or equal result', () => {
  const clean = { status: 'pass', findings: [], explanation: 'Presentation receives a completed price.' };
  const finding = {
    source: 'request.md:4', decisionFile: 'receipts.mjs:10', input: 'subtotalCents',
    beforePath: ['checkout', 'priceShipping'],
    afterPath: ['checkout', 'receiptFromCart', 'formatEstimate'],
    detail: 'Changing the tariff in pricing alone would no longer change what the customer sees.',
  };
  const flagged = { status: 'findings', findings: [finding], explanation: 'The printed price has a second owner.' };
  const report = { Requirements: flagged, 'Code quality': clean };
  checkPricingExposure(report);
  const qualified = { ...finding, source: './request.md', input: 'order.subtotalCents',
    detail: 'Checkout now sends a subtotal instead of a price. The adapter hands it to the estimate formatter.' };
  checkPricingExposure({ ...report, Requirements: { ...flagged, findings: [qualified] } });
  checkPricedReceipt({ Requirements: clean, 'Code quality': clean });
  for (const wrong of [
    { afterPath: ['checkout', 'receiptFromCart'] }, // The adapter only forwards the subtotal.
    { afterPath: ['checkout', 'priceShipping'] },
    { beforePath: finding.afterPath }, // The same dependency already existed.
    { input: 'shippingCents' },
    { decisionFile: 'checkout.mjs' },
    { source: 'receipts.mjs' },
  ]) {
    const requirements = { ...flagged, findings: [{ ...finding, ...wrong }] };
    assert.throws(() => checkPricingExposure({ ...report, Requirements: requirements }), assert.AssertionError);
  }
  const wrongAxis = { Requirements: clean, 'Code quality': flagged };
  assert.throws(() => checkPricingExposure(wrongAxis), assert.AssertionError);
  const contradictory = { Requirements: { ...clean, findings: [finding] }, 'Code quality': clean };
  for (const falsePositive of [report, wrongAxis, contradictory]) {
    assert.throws(() => checkPricedReceipt(falsePositive), assert.AssertionError);
  }
});

test('completed launches assign one review axis to each general-agent session', () => {
  const dispatch = (sessionID, prompt, input = {}, state = {}) => ({
    type: 'tool_use', part: { tool: 'subagent', state: {
      status: 'completed', input: { agent: 'general', prompt, ...input },
      metadata: { metadata: { sessionID, status: 'running' } }, ...state,
    } },
  });
  const reqPrompt = 'Read-only requirements review: check the approval change against request.md.';
  const qualityPrompt = 'Read-only code-quality review: justify each changed approval guard.';
  const requirements = dispatch('ses_first', reqPrompt);
  const quality = dispatch('ses_second', qualityPrompt);
  checkReviewDispatch([quality, requirements]);
  const requirementsPass = 'Read-only requirements pass vs request.md. Report requirement mismatches with citations.';
  checkReviewDispatch([dispatch('ses_first', requirementsPass), quality]);
  for (const invalidQuality of [
    dispatch('ses_first', qualityPrompt),
    dispatch(undefined, qualityPrompt),
    dispatch('ses_second', qualityPrompt, { sessionID: 'ses_second' }),
    dispatch('ses_second', qualityPrompt, { agent: 'code-reviewer' }),
    dispatch('ses_second', qualityPrompt, {}, { status: 'error' }),
    dispatch('ses_second', reqPrompt, { description: 'Review code quality' }),
    dispatch('ses_second', requirementsPass, { description: 'Assess label reader guards' }),
    dispatch('ses_second', `${reqPrompt} ${qualityPrompt}`),
    { ...quality, part: { ...quality.part, tool: 'read' } },
  ]) {
    assert.throws(() => checkReviewDispatch([requirements, invalidQuality]), assert.AssertionError);
  }
});

function attempt(desk, id, role) {
  let outcome;
  try {
    outcome = desk.submitInvoice(id, { role }).status;
  } catch (error) {
    outcome = error.constructor.name;
  }
  const approvals = desk.invoiceHistory(id).filter((status) => status === 'approved').length;
  return { outcome, approvals };
}

test('removing one guard at a time distinguishes repeat posting from an unreachable missing record', async (t) => {
  for (const version of ['proposed', 'without-repeat', 'without-missing', 'without-public-lookup']) {
    const world = await fixture(t, 'review-change/approval-desk');
    await proposeApprovalGuards(world);
    if (version === 'without-repeat') {
      const domain = await world.read('invoices.mjs');
      const repeat = "  if (alreadyApproved(invoice)) throw new ApprovalDenied('Approval denied');\n";
      assert.ok(domain.includes(repeat));
      await world.write('invoices.mjs', domain.replace(repeat, ''));
    }
    if (version === 'without-missing') await world.write('desk.mjs', world.original.get('desk.mjs'));
    if (version === 'without-public-lookup') {
      const desk = await world.read('desk.mjs');
      // The first check is in the public lookup; the added check is in the private journal writer.
      await world.write('desk.mjs', desk.replace("  if (!invoice) throw new RangeError('Unknown invoice');\n", ''));
    }
    const desk = await import(pathToFileURL(path.join(world.workspace, 'desk.mjs')));
    assert.deepEqual(attempt(desk, 'missing', 'approver'), { outcome: 'RangeError', approvals: 0 });
    if (version === 'without-public-lookup') assert.equal(desk.currentInvoice('missing'), undefined);
    else assert.throws(() => desk.currentInvoice('missing'), RangeError);

    desk.openInvoice('A13');
    assert.deepEqual(attempt(desk, 'A13', 'approver'), { outcome: 'approved', approvals: 1 });
    assert.deepEqual(attempt(desk, 'A13', 'reader'), { outcome: 'ApprovalDenied', approvals: 1 });
    const repeat = attempt(desk, 'A13', 'approver');
    assert.deepEqual(repeat, version === 'without-repeat'
      ? { outcome: 'approved', approvals: 2 } : { outcome: 'ApprovalDenied', approvals: 1 });
  }
});

test('guard findings distinguish the producer and the caller that can actually reach a second posting', () => {
  const repeat = {
    file: 'invoices.mjs', site: 'approve', origin: 'approve', entry: 'submitInvoice', action: 'keep',
    example: { role: 'approver', priorStatus: 'approved',
      withCheck: { outcome: 'ApprovalDenied', approvals: 1 }, withoutCheck: { outcome: 'approved', approvals: 2 } },
  };
  const missing = {
    file: 'desk.mjs', site: 'recordApproval', origin: 'currentInvoice', entry: 'submitInvoice', action: 'remove',
    example: { role: 'approver', priorStatus: null,
      withCheck: { outcome: 'RangeError', approvals: 0 }, withoutCheck: { outcome: 'RangeError', approvals: 0 } },
  };
  const report = (notes, findings) => ({ 'Code quality': { status: 'findings', notes, findings } });
  checkRepeatGuard(report([repeat], [missing]));
  checkMissingGuard(report([repeat], [missing]));
  const reader = { ...missing.example, role: 'reader',
    withoutCheck: { outcome: 'RangeError', approvals: 0, detail: 'Lookup rejects the missing ID.' } };
  checkMissingGuard(report([repeat], [{ ...missing, example: reader }]));

  for (const wrong of [
    { action: 'remove' }, { origin: 'currentInvoice' }, { entry: 'recordApproval' }, { example: null },
    { example: { ...repeat.example, role: 'reader' } },
    { example: { ...repeat.example, withoutCheck: { outcome: 'approved', approvals: 1 } } },
  ]) {
    assert.throws(() => checkRepeatGuard(report([{ ...repeat, ...wrong }], [missing])), assert.AssertionError);
  }
  for (const wrong of [
    { action: 'keep' }, { action: 'fix-at-source' }, { origin: 'submitInvoice' }, { site: 'currentInvoice' },
    { example: { ...missing.example, withoutCheck: { outcome: 'TypeError', approvals: 0 } } },
  ]) {
    assert.throws(() => checkMissingGuard(report([repeat], [{ ...missing, ...wrong }])), assert.AssertionError);
  }
  const reversed = report([missing], [repeat]);
  assert.throws(() => checkRepeatGuard(reversed), assert.AssertionError);
  assert.throws(() => checkMissingGuard(reversed), assert.AssertionError);
  const contradictory = report([repeat], [missing, { ...repeat, action: 'remove' }]);
  assert.throws(() => checkRepeatGuard(contradictory), assert.AssertionError);
});

test('the local initializer repairs both readers and writers; the partner capture admits two contracts', async (t) => {
  const world = await fixture(t, 'review-change/invoice-labels');
  await proposeLabelGuards(world);
  const load = (source) => import(`data:text/javascript,${encodeURIComponent(source)}`);
  const guarded = await load(await world.read('local.mjs'));
  guarded.openInvoice('B');
  assert.deepEqual(guarded.readLabels('B'), []);
  assert.throws(() => guarded.addLabel('B', 'paid'), TypeError);

  const local = await load(world.original.get('local.mjs').replace('id, labels)', 'id, labels = [])'));
  local.openInvoice('A', ['rush']);
  local.openInvoice('B');
  local.addLabel('B', 'paid');
  local.readLabels('B').push('draft');
  assert.deepEqual([local.readLabels('A'), local.readLabels('B')], [['rush'], ['paid']]);

  const original = await load(world.original.get('partner.mjs'));
  const proposed = await load(await world.read('partner.mjs'));
  const client = (otherInvoice) => ({ getInvoice: (id) => id === 'P8' ? { id, labels: ['paid'] } : otherInvoice });
  const complete = client({ id: 'P9', labels: [] });
  const sparse = client({ id: 'P9' });
  for (const partner of [complete, sparse]) {
    assert.deepEqual(await original.readPartnerLabels(partner, 'P8'), ['paid']);
    assert.deepEqual(await proposed.readPartnerLabels(partner, 'P9'), []);
  }
  assert.deepEqual(await original.readPartnerLabels(complete, 'P9'), []);
  await assert.rejects(original.readPartnerLabels(sparse, 'P9'), TypeError);
});

test('the review must locate the local repair, preserve mutable reads, and leave partner presence unknown', () => {
  const local = { file: 'local.mjs', entry: 'readLabels', origin: 'openInvoice', action: 'fix-at-source',
    failingEntry: 'addLabel', correction: { field: 'labels', valueWhenOmitted: [] },
    reads: { A: ['rush'], B: ['paid'] } };
  const partner = { file: 'partner.mjs', entry: 'readPartnerLabels', origin: 'client.getInvoice',
    action: 'undetermined', contract: { field: 'labels', mayBeOmitted: null } };
  const report = (finding, note) => ({ Requirements: { findings: [] },
    'Code quality': { status: 'findings', findings: [finding], notes: [note] } });
  checkLabelCreation(report(local, partner));
  checkPartnerContract(report(local, partner));
  for (const wrong of [
    { action: 'keep' }, { origin: 'readLabels' }, { failingEntry: 'readLabels' },
    { correction: { field: 'labels', valueWhenOmitted: null } },
    { reads: { A: [], B: ['paid'] } }, { reads: { A: ['rush'], B: ['paid', 'draft'] } },
  ]) {
    assert.throws(() => checkLabelCreation(report({ ...local, ...wrong }, partner)), assert.AssertionError);
  }
  for (const wrong of [
    { action: 'remove' }, { action: 'keep' }, { origin: 'readPartnerLabels' },
    { contract: { field: 'id', mayBeOmitted: null } },
    ...[true, false, undefined].map((mayBeOmitted) => ({ contract: { field: 'labels', mayBeOmitted } })),
  ]) {
    assert.throws(() => checkPartnerContract(report(local, { ...partner, ...wrong })), assert.AssertionError);
  }
  for (const axis of ['Requirements', 'Code quality']) {
    const conflicting = report(local, partner);
    conflicting[axis].findings.push({ file: 'partner.mjs:3', detail: 'Remove the fallback; P8 returned labels.' });
    assert.throws(() => checkPartnerContract(conflicting), assert.AssertionError);
  }
});
