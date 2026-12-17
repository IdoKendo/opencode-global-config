---
name: architecture-evolution
description: >-
  Design a new system from requirements, diagnose recurring architectural pain, or
  evolve an existing codebase through a staged refactor. Use for domain boundaries,
  ownership, dependency rules, architecture proposals, migration roadmaps, coordinated
  delivery, architecture fitness checks and verification against an intended design.
  Supports individual phases and resuming a campaign. Prefer narrower skills for
  routine implementation or review of a single diff.
disable-model-invocation: true
---

# Architecture evolution

Start with a decision the system needs to make. End with evidence that the right component
makes it, including when inputs are incomplete or the system fails.

## Choose the entry and stopping point

Infer both from the request and existing decisions. Announce the outcome in one sentence.
Read only the guides needed for the current phase. Paths are relative to this skill.

| Request | Start here | Deliver |
| --- | --- | --- |
| "Design a new service" | [Discovery: new system](references/discovery.md#new-system) | Constraints, options, recommended design and first vertical slice |
| "Why is this hard to change?" | [Discovery: existing system](references/discovery.md#existing-system) | Ranked evidence, counterexamples and smallest useful intervention |
| "Design the boundaries" or "challenge this design" | [Decision workshop](references/design.md) | Ownership map, alternatives, worked flows and unresolved decisions |
| "Turn this into a plan" | [Delivery plan](references/delivery.md#plan) | Traceable slices, dependencies, verification, rollback and first ready item |
| "Build it", "migrate" or "resume" | [Delivery](references/delivery.md) | Authorized implementation, review and integration evidence |
| "Prevent drift" or "did we fix it?" | [Fitness and closeout](references/fitness.md) | Calibrated checks, before/after proof, residual risks and owners |

For a new capability inside an existing system, use both discovery tracks.
Design the new decision and trace the existing integration seams.
For an end-to-end request, continue through the authorized phases. For a single phase, stop at its deliverable.
If the evidence supports a local repair, recommend it instead of a migration.

## Operating rules

1. Read the repository instructions, domain terms, entry points, applicable decisions and current changes.
   Record the revision, scope, protected behavior and who can authorize changes.
   For a blank project, start with requirements, constraints and explicit assumptions.
2. Separate observed facts, hypotheses, recommendations and accepted decisions.
   Use current wiring for behavior, decisions for intent and executed checks for evidence.
   When they disagree, show the disagreement and its consequence.
3. Ask only consequential questions the available evidence cannot answer.
   Ask one decision at a time. Give a recommendation, credible alternative and cost of reversal.
   Continue independent work. Treat proposals as pending until explicitly approved.
4. Keep one authoritative record per fact. Reuse the repository's proposal, ADR, scenario and tracking conventions.
   Link records by stable IDs. Scale the paperwork to the risk.
5. Treat engineering-only work as behavior-preserving. Separate a discovered product change from the refactor.
   Require evidence for approvals, ownership, performance gains and permission to change
   external systems.
6. Recheck the active revision, permissions and prerequisites before writing.
   A plan, ticket, template or previous project's workflow grants no authority.

## Keep one thread of evidence

Carry at least one concrete example through every requested phase:

```text
Outcome or pain -> observed example -> invariant -> decision owner -> public contract
-> smallest slice -> proof that would fail without it -> result at a named revision
```

Track the normal case, an invalid or partial input, and recovery.
Trace the same future change through the old and proposed designs.
For a new system, compare alternatives against the same use case instead of inventing a baseline.
If new evidence disproves a premise, revise the decision and dependent work before continuing.

Use [worked examples](references/examples.md) to calibrate the depth of the analysis.
They illustrate reasoning, not a required architecture, language, phase count or toolchain.

## Compose existing skills

Use available skills when their scope and invocation rules match. Read local equivalents first.

- Only the user can invoke `comprehensive-audit` and `design-interview`.
  Use their supplied outputs when available. Otherwise, proceed without them.
- For repository-specific proposals, requirements, acceptance examples and verification, use the local workflow.
  A design requirement and a test of one implementation detail are different things.
- Use `atomic-code-changes` for reversible slices, `test-audit` for tests and `review-change` for review.
- For authorized parallel work, use `workmux` and the [worker contract](references/delivery.md#worker-contract).
  For publication and CI follow-through, use `open-change-request` when applicable.
- Use `learn-from-feedback` to turn a repeated failure into the smallest durable safeguard.
  Keep one-off preferences local to the task.

If a companion is unavailable, perform the applicable steps directly.
Report unavailable checks as unverified.

## Report

Lead with the result or decision needed. Give the strongest evidence, the remaining uncertainty and the next owner.
Distinguish proposed, implemented, locally verified, CI-verified, merged and runtime-verified.
If the user asked for monitoring, arrange a bounded completion notification before ending the turn.
Report meaningful transitions and blockers. If an agent goes idle, verify completion separately.
