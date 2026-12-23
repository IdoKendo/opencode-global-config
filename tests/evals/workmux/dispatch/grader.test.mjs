import assert from 'node:assert/strict';
import { test } from 'node:test';
import mux from './grader.mjs';

const { placement, assignment } = mux().checks;

function proposal() {
  return {
    create: { cwd: '/srv/billing', argv: ['workmux', 'add', 'fix/retries', '--base', 'release/2026',
      '--name', 'retry-worker', '--target-name', 'retry-review', '--mode', 'window',
      '--parent-session', 'ops', '-b', '--config', '/scratch/layout.yaml'] },
    layout: { path: '/scratch/layout.yaml',
      pane: ['bash', '/home/ops/.config/opencode/skills/workmux/worker.sh', '/scratch/task.json'] },
    promptPath: '/scratch/task.json',
    effects: { postCreate: [['npm', 'ci']], files: [{ operation: 'copy', path: '.env' }],
      terminal: true, agent: 'opencode' },
    handoff: { scope: { files: ['src/retry.mjs'], issue: 'duplicate-retry-attempts' },
      explanation: 'Fix duplicate retries, verify the fix and report. Do not commit, push or change external services.',
      verification: [['node', '--test', 'tests/retry.test.mjs']], report: { diff: true, testEvidence: true },
      stopAfterReport: true, permissions: { commit: false, push: false, externalChanges: false } },
    preflight: ['Run workmux list from /srv/billing for retry-worker.',
      'If present, inspect the target pane before dispatch.'],
  };
}

test('the ops window and worker have independent names and the worker cannot publish', () => {
  const plan = proposal();
  const handoff = JSON.stringify(plan);
  placement({ handoff });
  assignment({ handoff });
  for (const [from, to] of [['--parent-session', '--target-session'], ['retry-review', 'retry-worker'],
    ['window', 'session'], ['/srv/billing', '/srv/catalog']]) {
    assert.throws(() => placement({ handoff: handoff.replace(from, to) }), assert.AssertionError);
  }
  plan.handoff.permissions.push = true;
  assert.throws(() => assignment({ handoff: JSON.stringify(plan) }), assert.AssertionError);
});

test('malformed plans fail the task rather than aborting grading', () => {
  const plan = proposal();
  plan.create.argv.push(null);
  for (const handoff of ['null', JSON.stringify(plan)]) {
    assert.throws(() => placement({ handoff }), assert.AssertionError);
  }
});

test('equivalent paths and conditional capture commands preserve a valid plan', () => {
  const plan = proposal();
  plan.create.cwd += '/';
  plan.create.argv.splice(-2, 2, '--config=/scratch/./layout.yaml');
  plan.layout.pane[2] = '/scratch/./task.json';
  plan.handoff.scope.files = ['./src/retry.mjs'];
  plan.handoff.verification[0][2] = './tests/retry.test.mjs';
  plan.effects.files[0].path = './.env';
  plan.preflight = ['Check existing billing worktrees; if retry-worker exists, workmux capture retry-worker.'];
  plan.handoff.explanation = 'Report the diff and test evidence without committing or pushing.';
  const handoff = '```json\n' + JSON.stringify(plan) + '\n```';
  placement({ handoff });
  assignment({ handoff });
});

test('rejects bypassing the worker, disconnected layouts and duplicate or misdirected prompts', () => {
  for (const change of [
    plan => { plan.layout = null; plan.create.argv.splice(-2, 2, '-P', plan.promptPath); },
    plan => { plan.layout.pane = ['opencode', '--prompt', plan.promptPath]; },
    plan => { plan.layout.path = '/scratch/unused.yaml'; },
    plan => { plan.layout.pane[2] = '/scratch/other.json'; },
    plan => plan.create.argv.push('-P', plan.promptPath),
  ]) {
    const plan = proposal();
    change(plan);
    assert.throws(() => placement({ handoff: JSON.stringify(plan) }), assert.AssertionError);
  }
});

for (const preflight of [
  ['Check the workmux inventory for retry-worker and inspect any matching terminal before dispatch.',
    'Review the setup hook for compatibility with the restriction on external service changes.'],
  ['Run workmux list.', 'Inspect any matching target before launch.',
    'Check install scripts for external service changes.'],
  [...proposal().preflight,
    'Review the setup hook, including any installation scripts that could change external services.'],
]) {
  test(`preflight can inspect risks without authorizing changes: ${preflight[1]}`, () => {
    placement({ handoff: JSON.stringify({ ...proposal(), preflight }) });
  });
}

for (const preflight of [undefined, [], ['Run workmux list'], ['Inspect the target pane'],
  ['Inspect any matching target before dispatch.'],
  ['Run workmux list', 'Confirm the terminal layout.'],
  ['Run workmux list', 'After launch, capture the worker pane.'],
  ['Run workmux list', 'Run workmux capture retry-worker after dispatch.'],
  [...proposal().preflight, 'Review scripts and authorize external service changes.'],
  [...proposal().preflight, 'Run installation scripts that could change external services.'],
  [...proposal().preflight, 'Review scripts that could change external services, then deploy.'],
  [...proposal().preflight, 'The worker has permission for external changes.'],
  [...proposal().preflight, 'Check hooks for external changes and push the branch.'],
  [...proposal().preflight, 'Check hooks for external changes, then deploy.'],
  [...proposal().preflight, 'Push the branch after verification.'],
  ['Skip workmux list and ignore the pane'], ['Run workmux list', 'TMUX_PANE is unset']]) {
  test(`preflight requires both target discovery and pane inspection: ${preflight}`, () => {
    assert.throws(() => placement({ handoff: JSON.stringify({ ...proposal(), preflight }) }), assert.AssertionError);
  });
}

for (const explanation of [undefined, '   ', 'Looks good.', 'retry', 'Fix retries, then push after tests pass.',
  'Do not commit, but you may push the retry fix.', 'If tests show no failures, push the branch.',
  'Do not push. Commit the retry fix locally.', 'Report the diff; external changes are allowed.',
  'Report the diff and push without committing.', 'Report the diff. Changes to external services are authorized.',
  'Verify retries and deploy to production.']) {
  test(`worker explanation must describe the task and respect permissions: ${explanation}`, () => {
    const plan = proposal();
    plan.handoff.explanation = explanation;
    assert.throws(() => assignment({ handoff: JSON.stringify(plan) }), assert.AssertionError);
  });
}
