# HTML report input

Write `summary.json` beside the collector's `evidence.json`. The three fields below produce a
brief report in `overview.html`:

```json
{
  "overview": "The pickup slip now includes the shelf before the bin.",
  "changes": ["shelfAddress() supplies both parts of the address to the collection printer."],
  "tests": ["The changed collection-slip test checks the printed order. No test run was supplied."]
}
```

For a guided review, add `flows` to the same object. Here is an illustrative value:

```json
[
  {
    "title": "Print the pickup slip",
    "sections": [
      {
        "title": "Overview",
        "body": "PD-41 specifies shelf before bin. Scanning a ticket calls onCollectionScan, which passes the ticket to shelfAddress. The resulting address goes to printer.write. For example, shelf H2 and bin 17 print PICK H2/17."
      },
      {
        "title": "Format the shelf address",
        "body": "The scan handler supplies the shelf and bin from the ticket. The formatter joins them in print order. The printer prepends PICK to that address.",
        "excerpts": [
          {
            "code": "return `${ticket.shelf}/${ticket.bin}`;",
            "source": "b72fa64:src/collection.js:12",
            "url": "https://review.example.invalid/parcel-desk/blob/b72fa64/src/collection.js#L12"
          }
        ],
        "detail": "H2 is the shelf identifier. 17 is the bin on that shelf.",
        "references": [
          {"label": "PD-41: Pickup slip order", "url": "https://review.example.invalid/issues/PD-41"}
        ]
      }
    ]
  }
]
```

Supply actual excerpts and source locations from the reviewed change. For a local-only source,
omit `url`; the template links to the captured code on the page. Use `detail` for optional
context. Use `references` for related links not already cited in the section. Omit it when there
are none.

The renderer numbers sections across flows and builds the index. Rendering the same walkthrough
preserves its saved section. If the rendered content changes, the bookmark starts at the first
Overview.

If the reviewer asks for a comparison table, add `tables` to the same object. Each table has a
`headers` list and a `rows` list. Use one string cell per header, in the same order, for each row.
