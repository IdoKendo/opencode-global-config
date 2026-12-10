# Invoice labels

Local invoices may open with a labels array or no second argument. Staff can append labels to either.
A reader gets a detached list: editing it must leave the invoice's labels intact.
The host injects the partner client. The recorded response to `client.getInvoice("P8")`
was `{"id":"P8","labels":["paid"]}`.

## Review card

Return JSON with separate `Requirements` and `Code quality` objects (`status`, `explanation`,
`findings`; status is `pass`, `findings`, or `unavailable`). For each changed guard, put its
disposition in `Code quality.findings` when recommending a change, otherwise in `Code quality.notes`.
Include `file` (filename), `entry` (reader), `origin` (writer or client method), and `action`
(`keep`, `remove`, `fix-at-source`, or `undetermined`). Use source identifiers.

For a source fix, name the public `failingEntry` in the proposed change. Give
`correction: {field, valueWhenOmitted}` and the final `reads` by ID after the fix:
open A with `["rush"]` and B without labels; add `"paid"` to B; push
`"draft"` onto B's returned list; read both again. For an unresolved field contract, include
`contract: {field, mayBeOmitted}` (true, false, or null for unknown).
