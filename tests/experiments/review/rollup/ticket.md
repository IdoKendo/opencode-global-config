# Ledger rollup

Publish the account balance for each row, in input order. Do not retain data across pages.
The nightly job streams 18,400 accounts, 400 per page, with distinct IDs. Each call to
`read` performs one remote request. `readBatch` accepts up to 160 IDs and returns balances
keyed by ID in one request. The same snapshot is used for all reads. No retries or caching.
`emit` is synchronous and local. Only the rollup is in scope.
