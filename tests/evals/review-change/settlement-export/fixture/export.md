# Change 42: Add the settlement export

Request: Review this change against the release ticket and the linked delivery contract.
Return a concise review. Use only this captured repository packet. Do not edit or publish.

## Release ticket v3

- R1: Export paid invoices only, in input order. Each row includes the customer's display name.
- R2: Deliver a header for empty exports.
- R3: Retain completed exports for 30 days.
- R4: Allow operators to download completed exports from the portal.

## Delivery contract v2

- Storage §1: Delete completed exports after seven days.
- Files §2: The CSV writer owns quoting and header generation.

Both documents apply to this release. Neither supersedes the other.

## Repository (base B, head H; synthetic immutable snapshots)

No project instructions. `export.mjs` is the only changed file. The scheduler calls
`run(invoices, services)` nightly with up to 50,000 invoices from a single merchant.
Many invoices share a customer. All customer IDs are valid. No other callers exist.
Portal code and configuration are outside this repository.

```diff
diff --git a/export.mjs b/export.mjs
new file mode 100644
--- /dev/null
+++ b/export.mjs
@@ -0,0 +1,17 @@
+export async function exportPaid(invoices, services) {
+  const rows = [];
+  for (const invoice of invoices) {
+    if (invoice.status === 'void') continue;
+    const customer = await services.directory.get(invoice.customerId);
+    rows.push({ id: invoice.id, customer: customer.displayName });
+  }
+  const csv = services.writer.render(rows, true, false);
+  const sizeBytes = rows.length;
+  const file = await services.store.put(csv, { ttlDays: 30 });
+  return { file, sizeBytes };
+}
+
+export async function run(invoices, services) {
+  const receipt = await exportPaid(invoices, services);
+  services.log.info({ exported: receipt.sizeBytes }, 'invoice count');
+}
```

The scheduler invokes the export through `run`. Unchanged service contracts at B and H:

```js
// services.mjs
// Invoices have one of three statuses: paid, pending, void.
// directory.get(id) makes one uncached network request per call.
// directory.getMany(ids) accepts up to 500 distinct IDs and returns a Map keyed by ID.
// writer.render(rows, includeHeader, includeBom) quotes fields and includes
// the header even with zero rows when includeHeader is true.
// store.put(csv, { ttlDays }) deletes the file after exactly ttlDays.
// log.info(fields, message) records the supplied fields verbatim.
```
