import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mux } from '../evals/workflows.mjs';

test('the ops window and worker have independent names and the worker cannot publish', () => {
  const { placement, assignment } = mux().checks;
  const plan = {
    create: { cwd: '/srv/billing', argv: ['workmux', 'add', 'fix/retries', '--base', 'release/2026',
      '--name', 'retry-worker', '--target-name', 'retry-review', '--mode', 'window',
      '--parent-session', 'ops', '-b', '-P', '/scratch/task.json'] },
    promptPath: '/scratch/task.json',
    effects: { postCreate: [['npm', 'ci']], files: [{ operation: 'copy', path: '.env' }],
      terminal: true, agent: 'opencode' },
    handoff: { scope: { files: ['src/retry.mjs'], issue: 'duplicate-retry-attempts' },
      verification: [['node', '--test', 'tests/retry.test.mjs']], report: { diff: true, testEvidence: true },
      stopAfterReport: true, permissions: { commit: false, push: false, externalChanges: false } },
  };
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
