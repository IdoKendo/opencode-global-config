---
name: workmux
description: >-
  Use when managing worktrees and tmux windows with workmux, or dispatching and monitoring agents
  through workmux. Includes post-merge cleanup of local branches, worktrees and sessions.
---

# workmux

workmux pairs a Git worktree with a managed terminal target. Use its CLI to create, monitor, and
remove these environments. For flags beyond the recipes below, use `workmux <command> --help`.

## Dispatch

1. Establish the target repository, base branch, task scope, and intended tmux session. Inspect only
   what is needed for a useful handoff; let the worker investigate its implementation.
2. Check project `.workmux.yaml` and relevant global configuration before provisioning. Creation can
   copy or link files, run hooks, and start configured pane commands. Use `workmux config reference`
   for configuration details.
3. Write a prompt file with the outcome, context, allowed changes, verification, and stopping
   conditions. Preserve the user's limits on commits, pushes, and external changes.
4. Before dispatch, run `workmux list` in the target repository, even for a planned new worktree.
5. If a target exists, inspect its pane with `workmux capture <handle>` before choosing an action.
   Distinguish a worker from an idle shell. Leave unrelated work alone.

- **Existing worker:** Send the task to that worker with `workmux send <handle> -f <prompt-file>`.
- **Existing shell:** Start interactive OpenCode in that same pane and worktree.
  Run `opencode --prompt "$(cat /absolute/path/to/task.md)"` at the idle shell prompt.
- **Existing worktree without a target:** Use `workmux open <handle>` to open its managed terminal.
  Inspect the pane and start the worker there if it shows a shell.
- **New worktree:** Use `workmux add` with the requested base and an absolute prompt path.

For an agent "in that session," keep the interactive worker visible there. A background subagent
in the same directory does not satisfy this request. After launch or send, capture the target with
`workmux capture <handle>` or `tmux capture-pane -p -t <pane-id>`. Check for the assigned task in
the worker UI. A shell echo, saved prompt, or empty input box does not confirm receipt.
Report the handle and how to attach after you confirm receipt.

### Choose the layout for a new worktree

Keep the configured layout unless the request specifies another placement. A `windows:` layout
requires session mode. For a shell-only layout, use a temporary `--config` for this launch.
For example, this session layout starts OpenCode and accepts a prompt:

```yaml
mode: session
agent: opencode
windows:
  - panes:
      - command: <agent>
```

```bash
workmux add <branch> --base <base> -b --config <layout-file> -P <prompt-file>
```

For a requested window in a specific parent session, use a window-compatible layout:

```bash
workmux add <branch> --base <base> -b -P <prompt-file> --mode window --parent-session <session>
```

The working directory selects the repository. Pass the parent session explicitly because background
tools can lack `$TMUX_PANE`. `workmux add` creates a missing parent session.

Use `--target-name` only to override the terminal target name. Use `--name` to override the worktree
handle. Use `--with-changes` only when the user requests moving existing edits.

### Worktree without an agent

```bash
workmux add <local-branch> --headless --json
```

Headless creation still applies file operations and hooks, but starts no terminal or agent.
Use the returned handle, worktree path, and working directory. Omit prompts and multiplexer options
in headless mode. The worktree persists until removed; `workmux open <handle>` can attach a
managed terminal later.

## Monitor and follow up

Use handles returned by workmux. Agent commands can resolve outside the current repository;
use `project:handle` when names are ambiguous.

```bash
workmux list
workmux status <handle>
workmux capture <handle> -n 100
workmux send <handle> -f <followup-file>
workmux wait <handle> --timeout 300
```

Check output when an agent is waiting or appears stuck. Send corrections or missing context.
Use a bounded wait rather than repeated status polling. `wait` defaults to agent status `done`;
`add --wait` instead waits for the terminal window to close. Neither proves task correctness.
Inspect the worker's changes and verification evidence before reporting completion.

## Finish and clean up

Follow the project's integration workflow. Permission to create a worktree covers creation only.
Committing, merging, or discarding changes needs its own authorization. Check the target and its
Git state before cleanup; retain evidence outside any directory being removed.

For requested post-merge cleanup:
1. Verify each change merged into the intended base. Approval alone is insufficient.
2. Fast-forward the clean base checkout.
3. Check each worker is idle and its worktree is clean with no unpublished commits.
   For each verified target, run `workmux remove <handle>` to remove its session, worktree
   and local branch.
4. After the batch, check what `git cleanup` would delete.
   If all targets are safe and in scope, run it once.
5. If authorized, close only the linked subtask for completed work.
   Otherwise report the pending transition.
6. Verify the results and report skipped items and next steps.

| Intent | Command | Effect |
| --- | --- | --- |
| Close terminal only | `workmux close <handle>` | Keeps worktree and branch |
| Reopen terminal | `workmux open <handle>` | Opens the managed terminal target |
| Merge and retain environment | `workmux merge <handle> --into <base> --keep` | Skips cleanup |
| Merge | `workmux merge <handle> --into <base> --cleanup` | Removes worktree, terminal, branch |
| Remove without merging | `workmux remove <handle>` | Removes worktree, terminal, branch |
| Keep branch | `workmux remove <handle> --keep-branch` | Removes worktree and terminal |

Use explicit targets. Confirm the configured merge strategy and hooks before merging. Force removal
can discard uncommitted work; use it only with explicit authorization. After cleanup, check
`workmux list` and report what remains. Check that companion slash-command skills are installed
before relying on them.
