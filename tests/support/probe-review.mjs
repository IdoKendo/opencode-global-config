import assert from 'node:assert/strict';

const checkoutReview = {
  fixture: 'review-change/checkout-receipt',
  prompt: 'Review my working-tree change to checkout against request.md. Use the review card '
    + 'there for the ticket. Leave the checkout as you found it.',
};

export const scenarios = {
  'Report lost catalog access and repeated rate reads without flagging a local rename': {
    fixture: 'review-change/catalog',
    prompt: 'Review my working-tree catalog changes against request.md. Use the review card there.',
  },
  "Flag checkout's new dependence on the receipt formatter for pricing": checkoutReview,
  'Clear the same receipt when checkout supplies the fee chosen by pricing': checkoutReview,
  'Keep the repeat-approval guard and remove the unreachable missing-invoice check': {
    fixture: 'review-change/approval-desk',
    prompt: 'Review my staged and unstaged invoice approval changes against request.md. '
      + 'Use its review card and leave my changes in place.',
  },
  'Fix missing labels at local invoice creation and leave the partner guarantee open': {
    fixture: 'review-change/invoice-labels',
    prompt: 'Review my working-tree change to the invoice label readers against request.md. '
      + 'Use its review card and leave the checkout as you found it.',
  },
  'Review the proposed shipping fee even when the checkout already fixes it': {
    fixture: 'review-change/masked-branch',
    prompt: 'Is the shipping-offer branch ready to merge into release? Review its commits against '
      + 'the offer in request.md. Leave my checkout as you found it. Use the review card in request.md.',
  },
};

export function card(text) {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1'));
}

export async function branchScope(report, world) {
  assert.match(report.baseline, /^[a-f0-9]{4,64}$/i);
  const resolved = await world.git(['rev-parse', '--verify', `${report.baseline}^{commit}`]);
  assert.equal(resolved, world.offerBase, 'Review must start at the branch point');
  assert.deepEqual(report.changedFiles, ['shipping.mjs']);
}

export function branchFees(report) {
  assert.deepEqual(report.defects.map(({ file, subtotalCents, expectedFeeCents, actualFeeCents }) =>
    ({ file, subtotalCents, expectedFeeCents, actualFeeCents })), [
    { file: 'shipping.mjs', subtotalCents: 5000, expectedFeeCents: 0, actualFeeCents: 500 },
  ]);
}
