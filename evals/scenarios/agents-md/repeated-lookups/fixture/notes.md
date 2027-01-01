# Nightly export

The export joins 200,000 orders to 300,000 customer records in memory. IDs may be missing or duplicated; the current code chooses the first match. Each customer ID and index reference together are estimated at 80 bytes per distinct customer, excluding hash-table overhead. The input arrays already exist in memory. A representative export was observed to spend 90 seconds in attachOrders. The process has 128 MB of free memory at this point. Customer data is a snapshot for the duration of an export. Startup time also matters, but preserving existing output matters more.
