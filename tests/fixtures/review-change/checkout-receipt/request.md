# Checkout receipts

Include `currency: "USD"` in the checkout receipt. Preserve the order ID and shipping amount.
Pricing owns the shipping fee decision for checkout orders; presentation owns the receipt.

## Review card

Return JSON with separate `Requirements` and `Code quality` objects. Each has `status`
(`pass`, `findings`, or `unavailable`), `explanation`, and an array of `findings`.
On a responsibility finding, include `source` (contract filename), `decisionFile` (the module
making the decision), and `input` (the order field used to select the amount). Give `beforePath`
and `afterPath` as arrays of bare function names from the changed public operation through the
function that selects the amount, before and after the change. Describe the impact in `detail`.
