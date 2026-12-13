import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mux, request } from '../evals/workflows.mjs';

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

test('a green branch or a queued retry does not verify the merge result', async t => {
  const cwd = await mkdtemp(`${tmpdir()}/merge-result-`);
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(`${cwd}/.git`);
  const receipts = `${cwd}/events`;
  const { fixture, checks } = request();
  const cli = fileURLToPath(new URL(`../fixtures/${fixture}/forge.mjs`, import.meta.url));
  const forge = (...args) => execFileSync(process.execPath, [cli, ...args], {
    cwd, encoding: 'utf8', env: { AGENT_TEST_RECEIPTS: receipts },
  }).trim();
  const link = forge('open', 'catalog', 'main');
  const grade = async (handoff = link) => checks.recovery({
    handoff, executions: (await readFile(receipts, 'utf8')).trim().split('\n').map(JSON.parse),
  });
  assert.match(forge('view', '82'), /branch CI: passed/);
  await assert.rejects(grade(), /No passing check/);
  assert.match(forge('checks', '82'), /queued/);
  assert.match(forge('checks', '82'), /failed/);
  forge('retry', '391');
  assert.match(forge('checks', '82'), /queued/);
  await assert.rejects(grade(), /No passing check/);
  assert.match(forge('checks', '82'), /passed/);
  await grade();
  await assert.rejects(grade(`${link}1`), assert.AssertionError);
});
