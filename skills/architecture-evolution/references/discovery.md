# Discovery

Work read-only until the user requests artifacts or implementation.
First write one sentence: "When ___ happens, ___ needs ___, even if ___."
Use the domain's terms. Ask what must be true before asking which technology should implement it.

## New system

1. Name the first consumer, the valuable outcome and the cost of getting it wrong.
   Define a concrete first transaction, its observable result and one failure the consumer can recover from.
2. Draw the system boundary. Identify authoritative sources, owners of writes, trust boundaries and external commitments.
   List what the system should delegate or decline to own.
3. Model identity, units, time, validity, provenance, ordering and deletion where they affect correctness.
   Distinguish unknown, absent, stale, zero and invalid. Describe legal transitions and rejected transitions.
4. Identify operational constraints: deployment, data sensitivity, latency, availability, recovery, team size and maintenance budget.
   Mark missing numbers as assumptions. Identify which assumptions would change the architecture.
5. Pick two credible changes: one expected soon, one expensive to reverse.
   Trace both through the simplest viable design. Add boundaries only where they protect a decision or isolate a failure.
6. Propose the smallest runnable path through real integration points.
   Include one observable result, one failure, recovery and a way to tell which occurred.
   If a technology choice is uncertain, propose a bounded experiment with a rejection criterion.

Prefer one deployable unit and direct calls when they meet the constraints.
Require a concrete reason for distributed ownership, durable queues, plugins or a second store.
Do not inherit a previous project's module taxonomy or mandatory layers.

## Existing system

1. Pin the base revision and identify supported entry points, variants, deployment modes and external consumers.
   Compare current composition with design decisions and older guides. Flag stale assumptions.
2. Select one expensive recurring change and one incident, near miss or recovery path.
   Use actual diffs, failures, traces or call sites. If history is unavailable, label likely pain as a hypothesis.
3. Trace both directions: from entry point to effect, then from the observed result to its source.
   Record where meaning, ownership, time or errors change. Include retries, cancellation and restart where relevant.
4. Find compensating code. Look for data reconstructed after it was discarded, duplicated predicates,
   repeated conversions, forwarding chains, accidental ordering and tests that need most of the system.
5. For each suspect mechanism, ask: Who needs this result? Must we implement it?
   What is the simplest correct implementation? What fails if we remove it?
   Check whether duplication actually represents different business meanings.
6. Establish a reproducible baseline. Count concrete changes, owners, dependencies or failure cases.
   Record scope, commands and exclusions. Use measured runtime data for performance claims.

For a large codebase, sample representative flows first. Expand to a complete inventory before promising exhaustive migration or enforcement.
Search for negative evidence, including legitimate exceptions and places where the current design already works.

## Finding card

```text
ID and symptom:
Who pays the cost, how often, and how severe is it?
Evidence: revision, paths/symbols, observed result, reproduction
Decision currently scattered or missing:
Essential complexity / accidental work:
Counterexample or competing explanation:
Keep / delete / repair locally / move ownership / investigate:
Smallest intervention and proof of improvement:
Confidence, unknowns and what would change the recommendation:
```

Return the highest-impact findings first. Avoid a shopping list of patterns.
Separate verified defects from design risks and preferences. Identify which finding to address first and why.
If the problem is unclear, propose the cheapest observation that discriminates between two explanations.
