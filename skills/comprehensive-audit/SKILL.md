---
name: comprehensive-audit
description: Run a comprehensive, read-only engineering audit of a repository, service, or module for simplification, deletion, maintainability, correctness, and efficiency. Use for broad codebase audits and tidy-first cleanup roadmaps, rather than reviews of a specific diff.
disable-model-invocation: true
---

# Comprehensive audit

Run this audit only when the user explicitly invokes `@comprehensive-audit`.

Audit the requested target for things we could simplify, improve, or make more
efficient. Default to the current repository if no narrower target is given.
Inspect the actual code and report in chat, then stop.

**Read-only.** Limit the audit to inspection and recommendations in chat.
Leave files, the Git index, commit history, remotes and external systems unchanged.
Skip commands that write artifacts, install tools, regenerate files, or touch live
systems. Describe proposed tests and benchmarks separately from checks actually run.

## Ask these questions in order

1. **Do we need this at all?** Identify the observable outcome and its consumers.
   Prefer eliminating unnecessary work over making it faster.
2. **If needed, do we need to own the implementation?** Check the standard
   library, platform, existing dependencies, and existing sources of truth.
   Verify equivalent semantics against the versions actually in use.
3. **If we must own it, what is the simplest correct implementation?** Prefer
   explicit, idiomatic control flow and local ownership. For Go and Kubernetes,
   consider Go's standard library, Kubernetes APIs, client-go, and controller-runtime
   before adding custom machinery. Explain why any necessary complexity should stay.

## Investigate

- Establish scope, revision and working-tree state where available. Read applicable
  instructions, domain vocabulary, architecture decisions and supersessions.
  Map entrypoints, modes, feature gates, data flows and ownership boundaries.
  Follow live wiring through consumers; distinguish intended contracts from current behavior.
- Trace startup, steady state, failure, retry, cancellation and shutdown. Inspect
  duplicate initialization, mutable globals, competing caches, unnecessary state
  machines, queues, workers, timers, resource cleanup and unbounded operations.
- Follow recurring work at realistic scale: repeated API calls, scans, joins,
  copies, allocations, serialization, batching and backpressure. For Kubernetes
  and metrics workloads, examine LIST/watch duplication, cache readiness and
  projections, query fan-out, scrape cost, cardinality and historical replay.
- Check correctness at boundaries: identity, timestamps, ordering, partial
  failure, missing versus empty data, retries and delivery guarantees. Preserve
  financial meaning, wire compatibility, observability and operational reliability.
- Verify deletion candidates across the repository. Check production and test
  callers, alternate builds, registration, reflection, configuration, scripts,
  generated code and interface obligations. Use history when helpful. Distinguish
  **no local caller** from **safe to delete**. Record unresolved external consumers.
- Review tests for obsolete behavior, duplicate coverage, vacuous assertions and
  mocks or production seams that only sustain unused machinery. Identify gaps in
  coverage of observable behavior. For each proposed test removal, name the tests
  that preserve its guarantees or flag the coverage that would be lost.
- Challenge each finding with counterevidence. Identify the actual failing input
  or interleaving for correctness risks. Quantify operation counts or complexity
  where possible; distinguish estimates from measurements. Report a speedup only
  when comparable before-and-after measurements show one. Otherwise, describe
  the expected effect and how to measure it.

## Apply Kent Beck's Tidy First?

Separate **priority by impact** from **implementation order**. For each proposed
change, ask whether a small structural tidy would make the next change safer or
easier. Recommend it only when it pays for itself. Prefer this sequence where applicable:

1. Delete verified unused code, obsolete tests and fixtures, then unused dependencies.
2. Remove redundant initialization and simplify sequential orchestration.
3. Consolidate duplicate state behind an existing authoritative source.
4. Remove queues, retries, workers and test support made unnecessary by earlier steps.
5. Reassess what remains before proposing performance work or ownership migrations.

Make each step independently reviewable, verifiable and reversible. Separate
behavior-preserving tidies from fixes, optimizations and contract changes. If a
cleanup also changes freshness, timing, failure handling, side effects or output,
split the steps or label it behavioral. Recommend characterization tests first
where behavior is uncertain. Remove tests for retired behavior only with its
retirement. Flag urgent fixes separately so cleanup never delays them.

## Report in chat

Lead with the most consequential findings, scope, evidence and gaps. Use stable
finding IDs and group findings under:

- Quick wins
- High-impact simplifications
- Performance and scalability opportunities
- Architectural simplifications
- Deletion candidates

For every finding include:

- **Location:** exact repository-relative paths, symbols and line ranges.
- **Evidence:** current behavior, consumers, why it matters, and whether observed
  in source, reproduced, inferred or conditional.
- **Recommendation and benefit:** the smallest justified change, classified as
  tidy, fix, optimization or contract change. State what work or complexity disappears.
- **Risks and verification:** contracts to preserve, decisions or ADRs to revisit,
  dependencies, and concrete tests, measurements or consumer checks.
- **Impact, effort and confidence:** rate each High, Medium or Low; explain uncertainty.

Call out important complexity worth keeping. Avoid cosmetic padding, speculative
rewrites, premature optimization and arbitrary abstraction. Report uncovered
areas and checks actually performed. Label tests you only read as "inspected, not run".
Report a pass only when you ran the test and verified the result.

Finish with a **prioritized top 10** by impact, risk, confidence and effort
(fewer if warranted), followed by a **tidy-first implementation order** referencing
the same IDs. Identify the first independently shippable tidy, urgent fixes that
can proceed separately, and work blocked on evidence or decisions. Stop there.
