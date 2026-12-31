---
name: workmux
description: >-
  Use when asked to launch, start, spawn, dispatch, or resume a coding worker, even without
  mentioning workmux (for example, "clone the repo and launch a worker there").
  For worker requests, use a background subagent only when explicitly requested.
  Also use for managing worktrees and tmux windows, dispatching and monitoring live agents
  through workmux, and post-merge cleanup of local branches, worktrees and sessions.
  Use for Workmux handoff decisions, including verifying receipt and deciding whether to retry
  a timed-out send, even in offline dry runs. Skip simple historical lookups in saved logs or transcripts.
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

- **Existing worker:** Verify the session and model below before sending work. Leave personal sessions alone.
- **Existing shell:** Start or resume the worker in that pane and worktree.
- **Existing worktree without a target:** Use `workmux open <handle>` to open its managed terminal.
  Inspect the pane and start the worker there if it shows a shell.
- **New worktree:** Use `workmux add` with the requested base and the worker layout below.

### Brief a new worker

Write for a fresh session that cannot see this conversation. Preserve the user's wording where
nuance matters, including later corrections. Point to sources the worker can access and include
essential context from sources it cannot. Explain why the outcome matters, who owns adjacent work,
and why any limits or exceptions apply. Separate your observations and hypotheses from user decisions.
Describe what success looks like and what evidence would demonstrate it. Unless the user or project
requires a method, leave implementation and verification choices to the worker. Before dispatch,
check that the brief stands alone without repeating inherited guidance.

### Select the worker model

Start the full OpenCode TUI in the requested pane. The status plugin tracks sessions through TUI tabs and routes.
Mini, `opencode run`, and background subagents lack that tracking. Set the model on the worker session only.

If the user specifies a model, resolve its exact chat ID with `tools.opencode.models` (`all: true` includes older models).
Check the requested provider first. If there is no unique exact match, stop and ask the user for the provider/model ID.
For example, verify GPT-6.1 Terra with `opencode models | grep -Fx openai/gpt-6.1-terra`.

For each new worker, choose one command. Without `--model`, the launcher reads `teamLead` from `~/.config/opencode/models.json`.

```bash
bash ~/.config/opencode/skills/workmux/worker.sh /absolute/path/to/task.md
bash ~/.config/opencode/skills/workmux/worker.sh --model openai/gpt-6.1-terra /absolute/path/to/task.md
```

Only `worker.sh` takes `--model` here. It checks the worktree catalog and creates a separate V2 session with `POST /api/session`.
It verifies `location.directory`, `model.providerID`, and `model.id` before starting `opencode --session "$session" --prompt "$prompt"`.

### Reuse or resume a worker

From the worker directory, match the pane's conversation to a session ID. Record the ID for follow-ups.
If the recent list has no unique match, use the recorded ID or ask the user for it.
The newest session may belong to another task in the same directory.

```bash
opencode api get '/api/session?limit=15' | jq -r --arg dir "$(pwd -P)" '
  .data[] | select(.location.directory == $dir) | [.id,.title,.model.providerID,.model.id] | @tsv'
```

Set `session` to the confirmed ID. Check the session before attaching because `--session` can create a missing session.

```bash
opencode api get "/api/session/$session" | jq '.data | {id,location,model}'
```

If the lookup fails or the ID or physical directory differs, stop.
Without a new model request, keep the resumed session's model. For a new assignment, use the requested model or `teamLead`.
If the model must change, switch only an idle delegated session. Example for GPT-6.3 Astra:

```bash
opencode api post "/api/session/$session/model" --data '{"model":{"providerID":"openai","id":"gpt-6.3-astra"}}'
```

Repeat the session GET to verify the model. If the TUI closed, reattach with `opencode --session "$session"` in the worker pane.
`worker.sh` creates a new session and loses the conversation context.
After the previous conversation and TUI model match, send the follow-up with `workmux send` as shown below.

### Confirm dispatch

After launch or `workmux send`, check `workmux status <handle>` and `workmux capture <handle> -n 100`.
Match the new user turn and model to the assignment. A shell echo, saved prompt, or empty input cannot confirm receipt.
If a dialog hides the model, check the latest assistant turn for this task:

```bash
opencode api get "/api/session/$session/message" | jq 'first(.data[] | select(.type=="assistant") | .model)'
```

If tracking fails, inspect `tmux capture-pane -p -t <pane-id>` for startup errors and check the session messages.
If delivery is uncertain, stop and report the uncertainty. Retry only after confirming the prompt failed to reach the worker.
Only after verification, report the handle, session ID, model, and attachment instructions.

### Choose the layout for a new worktree

For delegated work, use the worker launcher in a temporary `--config` for this launch.
Start from the project config because `--config` replaces it. Preserve hooks, file operations and companion panes.
Replace the agent command with the selected launcher command above.
Pass the absolute, shell-quoted prompt path directly to the launcher instead of using `-P`.
For the default shell-only session layout, use:

```yaml
mode: session
windows:
  - panes:
      - command: bash ~/.config/opencode/skills/workmux/worker.sh /absolute/path/to/task.md
```

```bash
workmux add <branch> --base <base> -b --config <layout-file>
```

For a requested window in a specific parent session, move `panes:` to the top level and remove `mode:` and `windows:`.

```bash
workmux add <branch> --base <base> -b --config <layout-file> --mode window --parent-session <session>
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
workmux send <handle> -f <followup-file> --wait --timeout 300
workmux wait <handle> --timeout 300
```

If the agent is `waiting`, inspect the dialog before sending input. `send --wait` can return at `waiting` or `done`.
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
