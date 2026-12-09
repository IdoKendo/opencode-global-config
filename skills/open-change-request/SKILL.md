---
name: open-change-request
description: >-
  Use when opening a GitHub pull request (PR) or GitLab merge request (MR), or when asked to
  follow its CI through failures, fixes, and a passing run.
---

# Open a Change Request

Opening the request starts CI follow-up. Keep working until CI passes for the latest revision
or a specific blocker needs someone else's action.

1. Confirm the source and target branches. Push the intended commits to the source branch.
   Open the request, or use the existing one for those branches.
2. Watch the GitHub Actions checks on the PR or the GitLab CI pipeline on the MR.
   Also check for merge conflicts with the target branch. If conflicts appear, resolve them
   on the source branch, push the fix, and recheck CI.
   Use the run linked to the request for its current revision, including merge-result runs.
   If checks have not appeared yet, verify whether the change should trigger CI.
   Keep watching while checks are queued or running.
3. If a job fails, read its log to find the cause. For a change-related failure, fix the cause
   and run the relevant local check. Commit and push the fix to the same source branch.
   For a transient runner failure, retry the affected job when the log supports a retry.
4. After each push or retry, watch the new or retried checks. Repeat the repair cycle as needed.
   Before reporting success, refresh the request and verify that CI passed for its latest revision.
5. Report the request link, verified commit, and CI result. If no CI applies, say so explicitly.
   If blocked, link the affected check and state the action needed to continue.
