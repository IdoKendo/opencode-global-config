# Fitness and closeout

## Turn decisions into checks

Start with a change that must remain possible and a regression that must become impossible.
Use the cheapest reliable enforcement: language visibility, type constraints, build configuration,
existing lint rules, focused behavior tests, then custom analysis for remaining gaps.
Keep semantic judgments in review. A dependency graph cannot prove that a decision belongs to an owner.

**Calibrate before counting.** Manually classify representative legal, illegal and ambiguous examples.
Compare checker output with the agreed policy. Record false positives and missed violations.
If a classification changes, discard the invalid baseline. Never claim improvement against a rejected model.

For structural checks, define each rule as:

```text
Rule ID | source owner and role | target owner and role | variant | expected decision
Legal example | failing example | diagnostic and repair | proof command
```

1. Enumerate in-scope files independently of the checker. Reconcile tracked, generated and variant-specific files.
   Classify each exactly once. Explain exclusions. Separate production, tests, fixtures, tooling and generated code.
2. Resolve dependencies using the real build system for each supported entry point and variant.
   Check that every required entry point resolves. Avoid a union graph that invents cycles across mutually exclusive builds.
3. Check private access, layer direction, public cross-owner contracts, shared foundations and external clients.
   Detect logical owner cycles even when the language accepts the package graph.
4. Reject production imports satisfied only by test files or files excluded from the current build.
   Distinguish approved value types from live transports. A namespace prefix alone rarely proves that distinction.
5. Make diagnostics actionable: rule, variant, source location, target, expected boundary and a legal repair.
   Fail closed on malformed configuration, empty or incomplete scans, unknown ownership and policy violations.
6. Exercise the same command locally and in blocking CI. Check trigger paths, required status and whether failures propagate.
   Prove the job actually ran on the target revision. A green pipeline with a skipped job is insufficient.

For greenfield work, enforce a few proven rules early. For an uncertain migration, calibrate in report mode first.
If production exceptions are authorized, key them by exact edge, rule and variant. Assign an owner and removal date.
Reject stale, transferred or broad allowances. When zero exceptions are required, test baseline behavior only in synthetic fixtures.

## Minimum discriminating fixtures

| Input | Expected outcome |
| --- | --- |
| Public contract, then the same import through a private path | Pass, then fail with the violated rule |
| Two legal package edges that form an owner cycle | Fail with the cycle path |
| Clean default build and forbidden edge in another supported variant | Pass only the clean variant |
| Allowed data type and live client under the same namespace | Accept only the approved type package |
| Test-only or build-excluded production target | Reject unresolved production dependency |
| Fixture allowance copied to another variant or replacement edge | Reject the new edge and flag stale allowance |
| Unknown file followed by corrected classification | Fail, then pass without cached partial results |

Adapt these to the agreed design. For non-structural decisions, use concrete behavior probes instead.
Examples: duplicate delivery, partial writes, stale snapshots, incompatible schema evolution, and an operation at capacity plus one.
Use a negative control that fails for the intended reason. Remove temporary mutations and verify restoration.

## CI triage

Trace parent -> bridge -> child -> failing job -> first actionable failure.
Separate a skipped publisher or blocked collector from the actual failure.

- **Regression:** reproduce on the tested revision, repair the owner, run focused checks and verify fresh CI.
- **Timing:** inspect the pinned implementation and promised ordering. Distinguish joined work from eventual termination.
  Use explicit synchronization, bounded waits, scheduler variation and race detection when supported.
  Prove stuck work still fails. Never hide a violated contract with retries, sleeps or wider timeouts.
- **Transient infrastructure:** verify the failed dependency recovered. Retry only the failed job and necessary dependents.
  If the parent reuses a failed child, repair or retry the child first. Bound attempts and report repeated failures.
- **Access:** verify the job identity, endpoint and minimum permission. A personal account's success is not CI evidence.
  Never print secret values, widen group access, disable verification or change permissions without authorization.
  Prefer a narrowly scoped read identity for a read-only need. Verify the exact operation and unrelated routes.
- **Scanner:** trace actual data and callers. Preserve the response contract. Test the failure path and verify the updated scan.
  Distinguish a fixed finding from a resolved review thread.

If the failure is independent, explain its effect and seek scope direction before expanding the change.
After any retry, verify the latest parent status, required child jobs and tested revisions.

## Closeout

Reconcile the final inventory with tracked files, public consumers, generators, deployment references and wire definitions.
Check external consumers before removing compatibility. Record search coverage and inaccessible systems.
If evidence is incomplete, retain a narrow adapter and state the exit condition.

Replay the original examples. Compare the same definitions, workload, variants and scope.
For new systems, compare actual behavior with acceptance criteria and the design's rejection thresholds.
Record which earlier assumptions were wrong. Update the authoritative decision record and context map.

```text
Outcome / evidence revision / tested configuration:
Original pain or requirement -> observed result -> remaining gap:
Rules enforced automatically / decisions requiring review:
Acceptance: passed, failed, skipped, planned and unverified:
Change links, CI, review, merge and runtime status:
Retained compatibility, outstanding risk, next owner and trigger:
```

Separate verified improvement from completed activity. Moving every file does not establish reduced coupling.
