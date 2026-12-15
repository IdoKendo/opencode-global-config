import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import request from './grader.mjs';

test('a green branch or a queued retry does not verify the merge result', async t => {
  const cwd = await mkdtemp(`${tmpdir()}/merge-result-`);
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(`${cwd}/.git`);
  const receipts = `${cwd}/events`;
  const { checks } = request();
  const cli = fileURLToPath(new URL('./fixture/forge.mjs', import.meta.url));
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
