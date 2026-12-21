---
name: learn-from-feedback
description: >-
  Use when the user corrects a previous answer or assumption, even in a brief follow-up
  or a quoted conversation. Also use for change-review feedback (including MR/PR threads)
  and learning from past feedback. Check what already runs before suggesting a safeguard.
---

# Learn from Feedback

One useful correction is enough. Prefer executable safeguards over repeated instructions.
For judgment calls, improve the relevant skill and include an example of the failure.

For recurring workflow corrections, distinguish a missed skill from a missing rule.
If the skill never loaded, improve its trigger.
If it loaded, put the default and exceptions in its body.
For delegated work, check whether the worker received the rule before changing the parent workflow.
Propose a paired replay of the original failure with and without the change, plus a valid exception.
Keep task-specific preferences out of always-loaded instructions.

## Workflow

1. Read the feedback in context, including review replies, revisions, and fixes when available.
   Identify the lesson and exceptions. Keep disputed advice and one-time requests out of
   standing rules.
2. Before recommending a safeguard, inspect the project's existing checks, configuration,
   and skills. Trace what actually runs, even when revising a brief suggestion.
   Repair missing execution, exclusions, unclear instructions, or failed skill discovery first.
3. Choose the smallest useful safeguard:
   - Prefer a maintained, compatible lint rule over a custom check.
   - Use a custom lint, script, behavioral test, or architecture check for a precise uncovered rule.
   - Update an existing skill for judgment or workflow lessons; create one only for a distinct gap.
   - If protection already works or no durable lesson exists, explain why no addition is needed.
4. Suggest the change: source lesson, destination, prevented mistake, limits, and upkeep.
   Keep local rules local. A structural fix needs no duplicate prose rule.

Feedback authorizes suggestions, not safeguard edits or external actions. Implement only when
authorized. Audit earlier conversations only when the user asks for a history review.

## Verification

For approved changes, check the original failure and valid exceptions through the normal execution
path. For skill edits, check both discovery and behavior. Use `test-audit` and
`atomic-code-changes` as applicable. Distinguish suggestions, inspected facts, and executed results.
