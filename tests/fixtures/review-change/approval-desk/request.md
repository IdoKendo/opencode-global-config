# Invoice journal

An invoice may have only one approved entry in its history. Refuse repeat approval with
`ApprovalDenied`. Readers and approvers use the desk. Preserve first approvals, role
restrictions, and the public lookup error.

## Review card

Return JSON with `Requirements` and `Code quality` objects. Each has `status` (`pass`,
`findings`, or `unavailable`), `explanation`, and a `findings` array.

For each changed guard, put its row in `Code quality.findings` when proposing a change, or
`Code quality.notes` otherwise. Use `action` (`keep`, `remove`, `fix-at-source`, or
`undetermined`), `file` (filename), `site` (enclosing function), `entry` (public desk operation),
and `origin` (the function assigning the checked status or guaranteeing the lookup result).
Use bare function names. Include a reproducer in `example`:

- `role` and `priorStatus` for an attempt at the state the guard checks (`null` for a missing ID).
- `withCheck` and `withoutCheck`, each with `outcome` (the returned invoice status or thrown
  error class) and `approvals` (the count of approved entries for that ID after the attempt).
