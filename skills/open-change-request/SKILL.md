---
name: open-change-request
description: >-
  Use when opening a GitHub pull request (PR) or GitLab merge request (MR), or when asked to
  monitor it for merge conflicts or CI failures and fix them.
---

# Open a Change Request

Keep working until the latest revision has no merge conflicts and all applicable CI checks pass,
or a specific blocker needs someone else's action.

1. Confirm the source and target branches. Push the intended commits to the source branch.
   Open the request, or use the existing one for those branches.
2. Check for merge conflicts when the request opens and whenever either branch changes.
   If the provider is still calculating mergeability, wait and check again.
   If the branches conflict, fetch the latest target branch and merge it into the source branch.
   Resolve conflicts to preserve the intent of both changes. If the intended behavior is unclear,
   report the conflicting files and ask which behavior to keep. Otherwise, review the result,
   run the relevant local checks, and push the resolution to the same source branch.
3. Watch the GitHub Actions checks on the PR or the GitLab CI pipeline on the MR.
   Use the run linked to the request for its current revision, including merge-result runs.
   If checks have not appeared yet, verify whether the change should trigger CI.
   Keep watching while checks are queued or running.
4. If a job fails, read its log to find the cause. For a change-related failure, fix the cause
   and run the relevant local check. Commit and push the fix to the same source branch.
   For a transient runner failure, retry the affected job when the log supports a retry.
5. After each push or retry, watch the new or retried checks. Before reporting success, refresh
   the request. Verify that the current branches have no conflicts and that applicable CI passed
   for the latest revision. If either branch changed, repeat from step 2.
6. Report the request link, verified commit, conflict status, and CI result. If no CI applies,
   say so explicitly. If blocked, state the action needed and link any affected check.
