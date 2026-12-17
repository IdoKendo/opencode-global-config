# Worked examples

These examples illustrate the method. Ask which premises hold in the actual project.

## New system: inventory reservations

**Brief:** A checkout service needs to reserve the last unit. Clients retry after timeouts.

**Question that changes the design:** Must disconnected sites accept reservations?
Assume no until confirmed. If yes, revisit allocation and reconciliation before choosing storage.

**Smallest design:** One service with one transactional owner for stock and reservations.
Checkout requests a reservation and cannot mutate stock. A transport adapter supplies a stable request ID.
The owner records the reservation, request fingerprint and decrement atomically.

**Rejected for now:** An asynchronous reservation queue adds a pending state, duplicate delivery and recovery work.
Revisit it when measured contention or disconnected operation makes the synchronous contract insufficient.

**Proof for requirement R1:** Start with one unit. Two different requests compete. Exactly one succeeds.
Lose the success response. Retry with the same ID and payload. Return the same reservation without a second decrement.
Reuse the ID with a different payload. Reject it. A failed write leaves one unit and no partial reservation.
After restart, the accepted reservation remains visible.

**First slice:** A real request through the storage boundary, a concurrency check, a failure probe and an observable outcome.
**Future change:** A second sales channel calls the same owner. If it must duplicate stock rules, reconsider the boundary.
**Guardrail:** Restrict stock writes to the owner. Use transaction-level checks for the invariant that imports cannot prove.

## Existing system: independent results in one report

**Pain:** A report combines confirmed registrations with an attendance forecast.
When the forecast service times out, the report drops the confirmed count too.
Consumers cannot tell whether nobody registered or the data is missing.

**Analysis:** Trace each field from its source to the reader. Identify which inputs each result requires.
Check how the contract represents zero, missing data and stale results.
If the contract requires a complete report, treat partial reporting as a separate behavior change.

**Decision:** Each source owns its result, timestamp and validity. The report owner decides what readers may see.
Share transport mechanics without sharing rules for interpreting the data.

**Counterexample:** Both fields count people. Substituting the forecast for a missing registration count would present an estimate as a fact.

**Proof:** Capture the current output for zero registrations, a missing count, a forecast timeout and recovery.
After each structural change, compare field values, timestamps and error responses with that baseline.
If partial reporting is approved, verify that a forecast timeout preserves the confirmed count and marks the forecast unavailable.
After recovery, verify that readers see both results again.

## Campaign: from an incorrect baseline to enforceable boundaries

An early checker counts calls to public interfaces as violations because it treats every cross-module call as private access.
The baseline is **unknown** until the checker distinguishes legal calls from forbidden ones.
Recalculate the baseline on the original revision before attributing any improvement to the refactor.

1. Inventory the tracked paths and compare actual dependency edges with manually reviewed examples.
2. Agree which decisions belong together. Give each owner a public entry point and private implementation where appropriate.
3. Pilot one owner. Preserve lifecycle, telemetry, external names, generated contracts and failure behavior.
4. Publish a prerequisite revision and explicit ownership of each example. Run independent slices in a bounded rolling queue.
5. After each squash merge, replay dependent work from its old parent tip. Verify a fresh integration result.
6. After consumer checks, retire obsolete forwarding code. Reconcile the final inventory, including added files.
7. Ratify the decision and enforce it across builds. Test the checker against misleading legal and illegal examples.

Derive the verification matrix from supported entry points, platforms, build modes and optional features.
List the supported combinations and explain any exclusions.
For example, enable an optional integration that introduces a forbidden dependency.
Verify that the checker rejects that configuration and still accepts the default build.

**What counts as success:** The representative change now has one decision owner.
The old unsupported dependency is rejected. A legitimate alternative still builds.
The original failure and recovery examples pass. Remaining shared paths have explicit reasons to exist.

## Prompts for individual phases

- `@architecture-evolution` Design the smallest first release. Challenge my assumptions before choosing services.
- `@architecture-evolution` Trace why adding a provider touches six modules. Diagnose only. Show one counterexample.
- `@architecture-evolution` Turn this decision into a reversible roadmap. Do not create tickets yet.
- `@architecture-evolution` Resume from the approved plan. Reconcile live changes before dispatching workers.
- `@architecture-evolution` Try to falsify our architecture checks. Propose the smallest missing guardrail.
- `@architecture-evolution` Compare the integrated result with the original pain. Separate evidence from remaining hypotheses.
