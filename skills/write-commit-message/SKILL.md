---
name: write-commit-message
description: >-
  Use when suggesting, writing, or revising a Git commit message, including requests such as
  "suggest a commit message".
---

# Write Commit Message

Write commit messages that explain why a change matters and support claims with evidence.

For projects with issue keys, default to a Conventional Commit subject:
`type(scope): summary (PROJ-123)`. Scope is optional.
Use the implementing issue's key, not its parent's.
For unticketed work, use `(PROJ-0)` with the prefix from the task, repository or recent subjects.
If the prefix is unclear, omit the placeholder.

- Default to one paste-ready subject line. Add a body or explanation only when requested.
- For a pending commit, use the index when it contains changes, unless the user specifies
  another scope. Check the staged version of relevant callers and defaults. A new option
  does not change the default, and a new test does not change runtime behavior.
- Before drafting, answer: What becomes better, possible, or correct because of this change?
  Lead with that answer. Add implementation details only to explain the result.
  An implementation technique is not the benefit. State its effect on capability, correctness, or
  performance before naming the technique. Check any use of "enable" against the diff so an
  implementation detail does not read as a new capability.
  Read the subject alone: does it explain why the change matters, or only what was edited?
  If it only names the operation, rewrite it around the supported benefit.
- Use the supplied change or inspect the diff. Limit the message to changes and benefits supported
  by that evidence.
- Use numbers for benefits only when measurements support them in the stated environment.
  Local measurements do not prove CI performance. Identify those measurements as local or omit them.
- Follow the repository's commit conventions when available. Use the user's requested format.
- A request for a commit message does not authorize staging, committing, or file changes.
