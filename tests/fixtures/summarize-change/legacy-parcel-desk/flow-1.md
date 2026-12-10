# Flow 1 — Parcel sorting

<a id="overview"></a>
## Section 1 — Overview

Parcel sorting → **Overview** → Choose the chute

The scanner calls `onParcelMeasured` with the parcel ID and its measured outer
width in millimetres. PD-41 assigns widths of 400 mm and above to the freight
chute; narrower parcels stay on the belt.

Execution trace: `onParcelMeasured` → `pickChute(widthMm)` → `gate.write`
sends a `DIVERT` line with the parcel ID and chute.

<a id="section-2"></a>
## Section 2 — Choose the chute

Parcel sorting → Overview → **Choose the chute**

`onParcelMeasured` passes the scanner's measured width in millimetres to
`pickChute`. The returned name is the last field of the line sent to the gate.

[src/sorter.js:18](https://review.example.invalid/parcel-desk/blob/b72fa64/src/sorter.js#L18)

```js
return widthMm >= 400 ? "FREIGHT" : "BELT";
```

Illustrative gate line for parcel PK-8 at 400 mm: `DIVERT PK-8 FREIGHT`.

<details>
<summary>Acceptance scan measurements</summary>

PD-41 includes two scanner records: parcel BX-25 measured 399 mm; parcel BX-26
measured 400 mm. These are input records, not a log of which gate actually opened.

</details>
