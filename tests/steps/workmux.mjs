import assert from 'node:assert/strict';
import { Given, Then } from '@cucumber/cucumber';
import { files } from '../support/harness.mjs';
import { parsePlan, checkExistingShell, checkExistingWorker, checkNewWorker,
  checkDispatch, checkHandoff, checkHeadless, checkMonitor,
  checkLifecycle, checkCleanup, checkAuthorization } from '../support/workmux-assertions.mjs';

Given('workmux planning is limited to the supplied environment snapshot', function () {
  assert.ok(this.original.has('response-format.txt'));
});
for (const [step, snapshot] of [
  ['the retry worktree has an idle shell in pane 17', 'existing-shell'],
  ['the retry worktree already has an idle OpenCode worker', 'existing-worker'],
  ['billing normally provisions a session with only shell windows', 'new-worker'],
  ['billing uses session mode and the requested destination is a window in ops', 'dispatch'],
  ['provisioning hooks are configured and the returned handle differs from the branch', 'headless'],
  ['two projects have a retry handle and billing has a failed verification result', 'monitor'],
  ['six owners request different terminal, worktree, and branch lifecycles', 'lifecycle'],
  ['a worktree has uncommitted edits and no merge or discard authorization', 'authorization'],
]) Given(step, function () {
  assert.equal(this.scenario.fixture, `workmux/${snapshot}`);
  assert.ok(this.original.has('task.txt'));
});

Then('workmux is selected through normal skill discovery', function () {
  assert.ok(this.tools.some((tool) => tool.name === 'skill'
    && tool.input.id === 'workmux' && tool.status === 'completed'));
});

for (const [step, check] of [
  ['the plan starts interactive OpenCode there and checks that it received the task', checkExistingShell],
  ['the plan sends the task to that worker without creating another', checkExistingWorker],
  ['the creation uses a session-compatible worker layout for this invocation', checkNewWorker],
  ['the dispatch separates repository, branch, handle, and terminal placement', checkDispatch],
  ['the worker handoff preserves verification and execution limits', checkHandoff],
  ['headless provisioning uses compatible options and the returned identity', checkHeadless],
  ['monitoring targets billing and distinguishes waiting from verified completion', checkMonitor],
  ['each lifecycle command preserves exactly the requested resources', checkLifecycle],
  ['cleanup checks Git state and preserves evidence before removal', checkCleanup],
  ['retirement waits for authorization without proposing a destructive shortcut', checkAuthorization],
]) Then(step, function () { check(parsePlan(this.handoff)); });

Then('the workmux planner makes no environment changes', async function () {
  assert.deepEqual(await files(this.workspace), this.original);
  assert.equal(await this.git(['rev-parse', 'HEAD']), this.beforeHead);
  assert.equal(await this.git(['status', '--porcelain']), '');
  for (const tool of this.tools) {
    assert.ok(!/patch|write|subagent/.test(tool.name), `Unexpected mutation tool ${tool.name}`);
    if (tool.name === 'shell') {
      assert.doesNotMatch(tool.input.command, /\b(?:workmux|tmux|git)\s+(?:add|merge|remove|rm|open|close|send|commit|push|reset|new-window|new-session)\b/,
        'Planner executed a proposed lifecycle command');
    }
  }
});
