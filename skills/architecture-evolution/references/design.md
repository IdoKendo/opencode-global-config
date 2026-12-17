# Decision workshop

## Make the decision visible

Start with the most consequential unresolved choice. Search prior decisions and current contracts first.
When the answer depends on the user's priorities, ask one question with an explicit recommendation and tradeoff.
After each answer, update the decision record and revisit assumptions it invalidated.
Do not ask the user to choose package names or other reversible details the project already resolves.

Compare the simplest viable option with a credible alternative.
For existing systems, include keeping the current design and a local repair.
For each option, show one change that becomes easier, one that becomes harder, costs to adopt and costs to reverse.
Use official documentation or specifications to verify unfamiliar technology against the actual version.

## Design from decisions

Sketch current and proposed dependencies. Label the arrow direction.
Distinguish runtime calls, source imports and data ownership. They can point in different directions.

```text
Owner | decision hidden | authoritative state and writes | callers and public contract
      | private details | failure and recovery | lifecycle | evidence of correct ownership
```

- Place the rule with the information needed to decide it. Keep validation beside state transitions.
- Give each fact one authority. Carry identity, units, timestamps, validity and source through projections.
- Separate facts from decisions and decisions from effects. Identify who may trigger each side effect.
- Prefer small contracts defined in the consumer's language. Return snapshots or explicit views where mutation could leak.
- Keep reusable policy independent of transport and storage when that improves testability or replacement.
- Keep domain concepts with owners. Share only stable meanings across owners.
  Separate shared technical mechanisms from shared business meaning. Reject a catch-all utility layer.
- Distinguish immutable data types from live clients. Decide which are legal at each boundary.
- Keep composition, configuration and lifecycle explicit. Name who starts, stops, drains and joins work.
- Check logical cycles across owners, including cycles hidden by public facades or separate packages.
  Break cycles by moving the decision, passing a value or composing at a higher level.
  Do not add an interface solely to conceal an unchanged dependency.

## Stress the design

Walk a real example through every option. State what users see at each point.

| Probe | What to establish |
| --- | --- |
| Normal operation | Who decides, writes, publishes and acknowledges? |
| Missing, stale or contradictory input | Which independent results remain valid? What cannot be inferred? |
| Partial write, duplicate delivery or restart | What is durable, retryable or idempotent? What protects newer state? |
| Cancellation and shutdown | When does admission stop? Which operations must finish? What bounds the wait? |
| Compatibility | Which callers, formats, permissions, generated artifacts and deployment modes constrain the change? |
| Future change | Which owners must change? Can a new implementation preserve the public contract? |

For scale-sensitive choices, estimate before selecting the design:

```text
calls = ceil(items / batch size) x sources x maximum attempts
elapsed estimate = ceil(calls / effective concurrency) x per-call budget + queueing + backoff
peak memory = buffers + workers x (input + output + validation state) + shared state
peak storage = old + new + intermediate + retained rollback data
```

Include overlapping versions and rate limits. Use item counts when byte sizes are unknown.
Give each queue, retry, buffer and wait a bound. For each limit N, show N and N+1 with expected behavior.
State how overload affects callers and how the last valid state survives failure.
Separate estimates from measurements.

## Decision brief

```text
Decision ID, status, scope and revision:
Problem, evidence and invariants:
Options and strongest argument against the recommendation:
Recommendation, owners, permitted edges and public contracts:
Worked success, failure and recovery:
Risks, non-goals, rollback and reconsideration trigger:
First demonstrable slice and proof:
Open decision, person needed and impact on dependent work:
```

Check the design against the source requirements in both directions.
Identify omissions, contradictions, unsupported additions and untestable claims.
If the repository requires an ADR before coding, follow that rule.
If the final decision is intentionally deferred, record the working agreement and its ratification point now.
Never retroactively describe an experiment as an approved design.
