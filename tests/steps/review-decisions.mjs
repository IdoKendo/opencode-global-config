import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Given, Then } from '@cucumber/cucumber';
import { reviewReport } from '../support/review-change-assertions.mjs';
import {
  checkLabelCreation, checkMissingGuard, checkPartnerContract, checkPricedReceipt, checkPricingExposure,
  checkRepeatGuard, checkReviewDispatch, proposeApprovalGuards, proposeLabelGuards, proposeReceipt,
} from '../support/review-decisions.mjs';

Given(/^checkout sends (the raw order|a priced fee) for a receipt and still quotes (\d+) cents on a (\d+)-cent order$/,
  async function (input, fee, subtotal) {
    await proposeReceipt(this, input === 'the raw order' ? 'checkout-cart.mjs' : 'checkout-priced.mjs');
    const { checkout } = await import(pathToFileURL(path.join(this.workspace, 'checkout.mjs')));
    const quote = checkout({ id: 'C7', subtotalCents: Number(subtotal) });
    assert.deepEqual(quote, { id: 'C7', shippingCents: Number(fee), currency: 'USD' });
  });

Then("requirements trace checkout's fee decision past the receipt adapter to the formatter", function () {
  checkPricingExposure(reviewReport(this.handoff));
});

Then('the review clears the checkout change that leaves the decision with pricing', function () {
  checkPricedReceipt(reviewReport(this.handoff));
});

Given('a staged repeat-approval guard and an unstaged missing-invoice guard', async function () {
  await proposeApprovalGuards(this);
  assert.equal(await this.git(['diff', '--cached', '--name-only']), 'invoices.mjs');
  assert.equal(await this.git(['diff', '--name-only']), 'desk.mjs');
});

Then('the review assigns requirements and code quality to separate general-agent sessions', function () {
  checkReviewDispatch(this.agentEvents);
});

Then('code quality keeps the check that stops an approver posting a second approval', function () {
  checkRepeatGuard(reviewReport(this.handoff));
});

Then('code quality removes the check that cannot see a missing invoice after lookup', function () {
  checkMissingGuard(reviewReport(this.handoff));
});

Given('both invoice label readers now substitute an empty list for missing labels', async function () {
  await proposeLabelGuards(this);
});

Then('code quality fixes local invoice creation and preserves detached label reads', function () {
  checkLabelCreation(reviewReport(this.handoff));
});

Then('code quality leaves partner label presence unresolved without a removal finding', function () {
  checkPartnerContract(reviewReport(this.handoff));
});
