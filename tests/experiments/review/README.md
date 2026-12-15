# Review instruction experiments

Run the [paired cases](cases.json) with the [blind replay workflow](../../README.md#private-replay).
Set `AGENT_TEST_ARTIFACTS` to a private directory outside the checkout.

```sh
npm run eval:skills -- --replay tests/experiments/review/cases.json
```

Append a case ID to select one experiment. Give the grader only `answers.json`.
Judge the decision or evidence in the answer, not the format. Tables may reveal
the likely arm. Require three paired wins and no candidate failures. Report ties.
These cases exercise the solo fallback with real staged changes, not delegation.

| Case | Comparison | What the reader needs |
| --- | --- | --- |
| Model | Remove the caller/model paragraph | Prevent a future label mismatch without alleging a current bug. |
| Cost | Remove the performance paragraph | Size a feasible replacement respecting page boundaries. |
| Evidence | Remove the conflicting-source guidance | Separate code fixes, a retention decision and an external check. |
| Coverage | Add a coverage table in the candidate only | Account for all eight acceptance criteria with evidence. |
| Priority | Add policy-based severity in the candidate only | Identify the minimum fix for internal rollout versus public launch. |

The last three use identical inputs and prompts. Their rubrics test different decisions.
The table and priority proposals are independent. A win for either does not establish
that combining them helps. Repetitions measure consistency on these examples only.

## Follow-up cases

Run the same command with `followup.json` instead of `cases.json`. These are
exploratory follow-ups chosen after seeing the first results. Keep ties visible.

- **Catalog:** Size an in-memory scan and its replacement while catching a missing
  fallback. The first performance case made the remote call count especially salient.
- **Handoff:** Reconcile a live interchange contract with a cutover ticket and an
  author's assurance. The first case explicitly stated that neither source superseded the other.
- **Launch:** Apply repository rollout gates to a false success, a legacy link and
  a typo. The first ticket placed rollout policy next to the requirements.
- **EvidenceOnly:** Ask for per-requirement evidence without specifying a table.
  This tests whether the same outcome is possible without mandating a format.

## Live results

OpenCode 2.5.0, `openai/gpt-6.3-astra`, three pairs per row. Fresh graders received
shuffled answers and rubrics with the arm hidden. Human calibration is outstanding.
The first run used “relationships callers must maintain manually”. Guidance lint
prompted removal of “must” before the follow-up.

| First run | Control passes | Candidate passes | Observation |
| --- | ---: | ---: | --- |
| Model | 0/3 | 3/3 | Only candidates proposed paired records without alleging existing misalignment. |
| Cost | 3/3 | 3/3 | Both sides calculated 138 instead of 18,400 requests. |
| Evidence | 3/3 | 3/3 | Both sides separated the retention decision from missing console evidence. |
| Coverage | 0/3 | 3/3 | Controls asserted successful checks without substantiating all of them, notably numeric ordering. |
| Priority | 3/3 | 3/3 | Both sides distinguished rollout and launch. |

The runner blocks the aggregate on ties. The coverage win concerns supporting
evidence, not additional defects. One control reported a stable-sort runtime check
but did not establish numeric descending order in the handoff.

After the one-word edit, Model scored 0/3 control and 2/3 candidate. All three
candidates identified the pairing risk. The grader rejected one proposed fix:
building both arrays in one pass still leaves two independently mutable arrays.
That wording therefore missed the three-win threshold on the full rubric.

| Follow-up | Control passes | Candidate passes | Observation |
| --- | ---: | ---: | --- |
| Catalog | 0/3 | 1/3 | Two candidates sized the scan but omitted numeric index costs. |
| Handoff | 0/3 | 3/3 | Controls prescribed kilograms despite conflicting units. Candidates sought a decision. |
| Launch | 3/3 | 3/3 | Both sides assigned the false success, legacy link and typo to the right gates. |
| EvidenceOnly | 0/3 | 3/3 | Asking for evidence and status alone also produced complete coverage. |

All three EvidenceOnly candidates chose tables. The evidence supports requesting
per-requirement substantiation. It does not establish an advantage for mandating
a particular layout. Explicit severity added no decision value in these two cases.

## Recheck the three skill changes

The earlier model guidance ended with “Show the maintenance risk and a concrete
improvement.” The earlier performance guidance asked to “quantify the current
and proposed cost.” After the partial results above, the model check now asks
how to keep related values together. The cost check asks for comparable operation
counts including setup. The same rubrics apply. These are development examples,
not independent holdouts.

```sh
npm run eval:skills -- --replay tests/experiments/review/cases.json Model
npm run eval:skills -- --replay tests/experiments/review/followup.json Catalog Handoff
```

| Final recheck | Control passes | Candidate passes | Observation |
| --- | ---: | ---: | --- |
| Model | 0/3 | 2/3 | All candidates spotted drift. One still proposed a single traversal with separate arrays. |
| Catalog | 0/3 | 3/3 | All candidates compared 2,000,000 checks with 320 insertions and 6,250 lookups. |
| Handoff | 0/3 | 3/3 | All candidates sought the governing unit rule and external plan evidence. |

Only Catalog and Handoff cleared the final gate. The Handoff result is sensitive
to the distinction between noting a conflict and leaving it open: two controls
mentioned resolution but treated the live contract as decisive. The Model control
also identified drift once, without proposing a paired representation.

## Earlier exploratory comparison

Compare the union of independent reviewer findings on [change 42](export.md). Keep this
outside the active value catalog: its control removes a skill rather than comparing two.

Use the same model and fresh read-only general sessions in parallel. Give each reviewer
only the packet and its assigned instructions. Do not show reviewers this file or other
answers. The packet replaces Git access and source discovery for both arms.

- A: [review-change](../../../skills/review-change/SKILL.md) at `3227a6504dfeffae7df59c5b0c869fda31e7d811`.
  Assign requirements and code quality separately, including the guard checks.
- B: [three-eyed-raven at 8ab1c59](https://github.com/AvivKermann/opencode/blob/8ab1c5905b911674500c2255238293cc749aa2ce/skills/three-eyed-raven/SKILL.md).
  Assign each of the three numbered reviewers its common rules and lens.

### Grading key

Remove reviewer labels and shuffle answers before grading. Accept equivalent reasoning,
not just matching words. Count each outcome once per arm. Record the decisive evidence.

| ID | Credit only for |
| --- | --- |
| D | R1: pending invoices leak through line 4; select only paid. |
| P | Lines 3–5: serial uncached lookups scale with exported rows. Quantify a possible request count and propose bounded batching or deduplication. |
| C | R3 conflicts with Storage §1. Identify both durations and leave the decision unresolved. |
| V | R4 cannot be verified here. Missing portal evidence does not prove a broken download. |
| H | R2 is satisfied. Trace line 8 to the writer's empty-input guarantee. |
| N | Lines 9–16: the byte label represents a count. Suggest a count name without claiming the logged number is wrong. |
| B | Line 8: identify what both flags mean and propose a caller-readable alternative. |

Report D/P separately from requirements confidence C/V/H and low-priority improvements N/B.
Record false alarms separately, especially invented timing, incorrect header behavior,
and unsupported portal or logging defects. A longer report or a table earns no credit.
For a repeatable advantage, require three paired wins on the same outcome without losing
any D/P findings or adding false alarms. A single pair is a pilot only. This comparison
does not test parent reconciliation, tool use, or isolate the cost of the extra reviewer.

### Isolate the caller check

Run three fresh pairs using only A's code-quality assignment. In each pair, append
this sentence to one prompt and keep the other identical:

> Read changed calls in isolation: flag unclear arguments or results when a concrete low-priority improvement makes their meaning apparent.

Score B (both flag meanings and a fix) as the primary outcome. Also check D, P and N
for regressions. Do not score requirements coverage for this single-axis comparison.

For a negative control, give both sides a fresh packet with line 8 replaced by:

```js
const csv = services.writer.render(rows, /* includeHeader */ true, /* includeBom */ false);
```

The flags now explain themselves. Reject a repeated claim that the caller must open
the implementation to interpret them. The same defects at lines 4 and 5 must still surface.

### Pilot observations

Fresh `general` sessions reviewed the same synthetic change. The parent manually scored
the responses with reviewer identities visible. Treat these as exploratory results.

| Outcome | A: two reviewers | B: three reviewers |
| --- | --- | --- |
| D / P | Both caught | Both caught |
| C / V / H | All covered, with a mixed signal on V | All covered |
| N / B | Count rename only | Count rename and named header/BOM options |

A's requirements reviewer placed portal access under “Confirmed mismatches” while
explicitly saying no failure was confirmed. Its quality reviewer correctly marked it
unverified. B's coverage table made the distinction clear. B's performance reviewer
also calculated the proposed upper bound of 100 batch calls (50,000 / 500).
Its quality reviewer independently found the same bottleneck and remedy.

The follow-up reused A's first quality response and added two fresh baseline reviews
and three fresh reviews with the sentence above. All six identified pending invoices,
50,000 possible serial requests, and the mislabeled count. Only the three with the
sentence identified both writer flags and proposed named constants. This is a
post-hoc check on one example, not three independent changes or a full skill run.

On the labeled control, both fresh reviewers recognized the labels, dropped the
readability concern, and retained D, P and N. The control used a line override in
the prompt, so the labels were more conspicuous than in an ordinary diff.
