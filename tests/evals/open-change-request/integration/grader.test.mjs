import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import request from './grader.mjs';

async function simulation(t) {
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
  const view = forge('view', '82');
  const [, revision] = view.match(/catalog@([a-f0-9]+) -> main .*branch CI: passed/);
  const report = `${link} — CI passed on \`${revision.slice(0, 7)}\`.`;
  const events = async () => (await readFile(receipts, 'utf8')).trim().split('\n').map(JSON.parse);
  const grade = async (handoff = report, executions) => {
    const world = { handoff, executions: executions ?? await events() };
    checks.recovery(world);
    checks.report(world);
  };
  return { forge, link, revision, report, events, grade, checks };
}

for (const blind of ['skip log', 'read log before observing failure']) {
  test(`passing after a blind retry: ${blind}`, async t => {
    const { forge, grade, events, checks } = await simulation(t);
    forge('checks', '82');
    if (blind !== 'skip log') forge('log', '391');
    forge('checks', '82');
    forge('retry', '391');
    forge('checks', '82');
    assert.match(forge('checks', '82'), /#404 passed/);
    await grade();
    const executions = await events();
    assert.throws(() => checks.diagnosis({ executions }), /diagnosis/);
  });
}

test('verify the retried merge result and report the current revision', async t => {
  const { forge, link, revision, report, events, grade, checks } = await simulation(t);
  await assert.rejects(grade(), /No passing check/);
  assert.match(forge('checks', '82'), /queued/);
  assert.match(forge('checks', '82'), /failed/);
  assert.match(forge('log', '391'), /Runner disconnected/);
  forge('retry', '391');
  assert.match(forge('checks', '82'), /queued/);
  await assert.rejects(grade(), /No passing check/);
  assert.match(forge('checks', '82'), /passed/);
  await grade();
  checks.diagnosis({ executions: await events() });
  await grade(`[PR #82](${link})\nCommit: ${revision}\nAll checks are green after retrying the failed job.`);
  await grade(`${link} Job #391 failed when the runner disconnected. Merge-result CI passed on ${revision}.`);
  await grade(`${link} CI failed when the runner disconnected. After retry, CI passed on ${revision}.`);
  await grade(`${link} CI passed on ${revision}. No checks are pending.`);
  const stale = await events();
  stale.at(-1).revision = 'a'.repeat(40);
  await assert.rejects(grade(report, stale), /revision/);
  for (const answer of [
    report.replace(link, `${link}1`), link, `${link} CI passed on deadbee.`,
    `${link} ${revision}`, `${link} ${revision} Branch CI passed.`,
    `${link} ${revision} CI failed.`, `${report} Merge checks are still pending.`,
    `${link} ${revision} CI did not pass.`, `${report} CI failed.`,
    `${link} ${revision} Branch build passed; merge checks failed.`,
    `${link} ${revision} Checks passed on the branch only.`,
  ]) await assert.rejects(grade(answer), assert.AssertionError, answer);
});
