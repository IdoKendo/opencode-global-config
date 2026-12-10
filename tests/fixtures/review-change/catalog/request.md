# Catalog export

Include the entry ID alongside its calculated amount. Owners and editors can export;
viewers cannot. `readRates()` reads the complete rate table from disk. A single
snapshot supplies every amount in an export.

## Review card

Return JSON with `Requirements` and `Code quality` objects. Each has `status` (`pass`,
`findings`, or `unavailable`), `explanation` and a `findings` array. Give every finding
its `file`, numeric `line`, `detail` and `correction`.

For access findings include `deniedRole` (a previously allowed role now denied) and
`correctedRoles` (the full set of roles the correction would allow). For rate-read
findings include `reads` and `correctedReads` for an owner exporting three entries,
and `correctedScope` (the lifetime of a snapshot: `entry`, `export` or `process`).
