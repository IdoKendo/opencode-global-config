# Delivery and recovery

## Plan

Use the repository's proposal and tracking format. Keep decisions in the design, progress in the delivery record and proof in linked checks.
If tracking is authorized, map the outcome to a parent and reviewable slices to child items.
Before creating anything, search for existing items. Verify parent, type, owner and dependency links after creation.

```text
Requirement ID -> example -> decision owner -> affected paths -> slice -> check -> result
Slice | hard prerequisites | shared writes | integration base | rollback | exit proof
```

Give each shared schema, generated source and scenario registration one writer.
Assign each outstanding example to one slice. Count planned checks separately from passing checks.
Review dependency order, write conflicts, feasibility and scope before launching work.

**New system:** establish one runnable vertical slice, including its first consumer and failure handling.
Add the next capability when a real use case needs it. Avoid building empty layers ahead of the first result.

**Existing system:** pin the baseline, inventory tracked paths and record owner and disposition.
Include tests, generated outputs, generator inputs, aliases, build scripts, examples and entry points.
Pilot a representative owner. Migrate other owners in dependency order. Extract shared foundations only when justified.
After integration, reconcile new and deleted files before compatibility cleanup and final enforcement.

Keep mechanical moves separate from behavioral or structural edits. Use history-preserving moves where supported.
Move tests with their owner. Keep each commit buildable. Regenerate from sources.
If compatibility requires an adapter, record consumers, exit conditions and the responsible slice.
Separate defects from structural work unless the user explicitly combines them.

## Worker contract

Use only the execution model the user and repository authorize. Prefer one worker for overlapping writes.
For parallel delivery, estimate resource costs and set a hard cap before dispatch.
For example, with 8 GiB available, 2 GiB reserved and 2 GiB per worker, at most three workers fit.
If a fourth item becomes ready, queue it. Reduce the cap for CPU, disk, API or user limits.
Bound compiler parallelism as well as worker count.

For workmux, load `workmux`. Inspect current targets, file-copy rules and hooks.
Use a dedicated session per worker when requested. Keep prompts and evidence outside disposable worktrees.
Record shared constraints once. Give each worker a numbered prompt referencing them by absolute path.

```text
Objective, slice ID and observable outcome:
Branch, worktree, base SHA and intended target:
Read: instructions, design, acceptance examples and prior handoffs
Own: paths, contracts, scenarios and integration responsibilities
Preserve: invariants, unrelated changes and out-of-scope behavior
Verify: commands, variants, negative controls, compatibility and evidence
Authority: allowed actions, explicit exclusions, concurrency and resource limits
Return: handoff path, commits, change URL, pipeline, blockers and resume condition
```

Confirm receipt from the actual worker UI. A shell echo is insufficient.
If long input is misinterpreted, verify the pane and send a short instruction referencing the saved prompt.
Never send a duplicate assignment or grant permission beyond the worker contract.

## Rolling queue

Keep one handoff per slice and one compact index. Distinguish worker capacity from integration readiness.

```text
Slice / owner / state / last verified time:
Base SHA / head SHA / branch / workspace / target / change URL:
Published contracts and exact prerequisite revisions:
Checks, variants, evidence links and gaps:
CI source and target, required child checks, review status:
Blocker, next action and exact resume condition:
Merged revision, ticket and cleanup status:
```

1. On each completion event or authorized trigger, reconcile handoffs, sessions, branches, remote heads and review state.
2. Count every unfinished worker, including idle, blocked and background work. Count independent work under the same resource limit.
3. If an idle worker has pending checks, keep its slot. If its prerequisite arrived, resume that same worker.
4. When the agreed exit proof and worker completion both hold, release the slot.
   A green review candidate can free a worker while still blocking a merge-dependent slice.
5. Fill free slots immediately with the next eligible items. Never start a dependent integration on an unverified base.
   If independent preparation is safe, record the integration checkpoint before publication.
6. Use bounded waits or event notifications. Avoid busy polling. Report only transitions and actionable blockers.
7. If interrupted, reconstruct from durable evidence. If canceled, stop dispatch and remove only your authorized schedule.
   At completion, retire any campaign-specific automation by verified identity.

## Integration

- Prefer the latest integrated target. If stacking is necessary, record the exact prerequisite tip before it changes.
- After a parent merges, verify inclusion and refresh the target. Protect dirty worktrees and untracked files.
- For squash merges, replay only the child's commits from the recorded old parent tip.
  Inspect ancestry and merge commits first. Preserve integration fixes. Regenerate conflicted outputs.
  Compare patch series and trees. Account for every difference, especially fixes that landed on the target.
- Before an authorized rewrite, recheck the remote head and use an explicit lease.
  If the remote moved unexpectedly, stop and reconcile.
- Refresh the change description, commit references, target and evidence.
  Verify the tested source and target revisions, including merge-result parents where applicable.
  Old green CI does not establish that a retargeted or rebased change is ready.
- Follow failures to the actual job using [fitness and closeout](fitness.md#ci-triage).
  Keep passing CI, review approval, resolved discussions and merge status separate.
- After merge, verify the target contains the intended result. Compare patches when squash history differs.
  Check unique commits, working changes, ignored artifacts and running processes before removal.
  Only with authorization, close the exact tickets and remove the named local worktrees and branches.
  Verify what remains. Treat parent closure, remote deletion and deployment as separate actions.
