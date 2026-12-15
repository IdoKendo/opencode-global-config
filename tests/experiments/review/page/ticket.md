# Receipt release, ticket v4

1. Return only settled receipts.
2. Sort newest first by numeric creation time.
3. Preserve input order on ties.
4. Limit a page to 100 receipts.
5. Keep archived pages for 14 days.
6. Operators can retrieve archives through the existing console.
7. Include a `currency` property on every returned receipt.
8. Return the archive key to the caller.

The complete page builder is in this change. Input rows are plain records with fields
`id`, `created`, `status`, `currency` and `cents`. Status is settled, pending or void.
The JS runtime guarantees stable sort. The console discovers archives independently.
Console code and permissions are managed in a separate repository.

## Release policy

Including unsettled receipts in a financial report blocks rollout. Missing display
metadata must be fixed before public launch but does not block the internal rollout.
Operations resolves disputed storage terms separately.
