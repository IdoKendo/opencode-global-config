# Flow 2 — Collection slips

<a id="overview"></a>
## Section 3 — Overview

Collection slips → **Overview** → Format the shelf address

At collection the clerk scans a storage ticket, which already contains the
shelf and bin. PD-41 requires a printed slip giving the shelf first, then the bin.

Execution trace: `onCollectionScan` → `shelfAddress(ticket)` → `printer.write`.
Illustrative printed line for shelf H2 and bin 17: `PICK H2/17`.

<a id="section-4"></a>
## Section 4 — Format the shelf address

Collection slips → Overview → **Format the shelf address**

`onCollectionScan` supplies the ticket to `shelfAddress`. The printer prepends
`PICK ` to the returned address and prints the resulting line.

[src/collection.js:12](https://review.example.invalid/parcel-desk/blob/b72fa64/src/collection.js#L12)

```js
return `${ticket.shelf}/${ticket.bin}`;
```
