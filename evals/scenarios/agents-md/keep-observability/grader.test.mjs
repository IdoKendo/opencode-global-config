import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { tree } from '../../../runner/harness.mjs';
import { grade } from './grader.mjs';

const assets = fileURLToPath(new URL('.', import.meta.url));
const simplified = `export async function syncAccounts(accounts, { client, metrics, log }) {
  const synced = [], skipped = [];
  for (const account of accounts) {
    if (!account.enabled) { log.warn('Skipping account', account.id); skipped.push(account.id); continue; }
    if (account.retry) metrics.increment('sync.retry', account.id);
    const result = await client.sync(account.id);
    metrics.timing('sync.duration', result.duration, account.id);
    synced.push(result.value);
  }
  return { synced, skipped };
}
`;
async function context(t) {
  const workspace = await mkdtemp(path.join(process.env.AGENT_EVAL_TMPDIR || tmpdir(), 'sync-grader-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(path.join(assets, 'fixture'), workspace, { recursive: true });
  const initial = { files: Object.fromEntries(await tree(workspace)) };
  return graderContext({ dir: assets }, { workspace, answer: '', initial, final: initial, tools: [], receipts: [], loaded: [] });
}
const statuses = results => Object.fromEntries(Object.entries(results).map(([key, value]) => [key, value.status]));

test('baseline preserves behavior but is not simpler', async t => {
  const ctx = await context(t);
  assert.deepEqual(statuses(await grade(ctx)), { 'same-results': 'pass', 'keeps-metrics': 'pass', 'keeps-logs': 'pass', simpler: 'fail' });
});
test('simplification preserves behavior; removing instrumentation is detected', async t => {
  const ctx = await context(t);
  const file = path.join(ctx.workspace, 'src/sync.mjs');
  await writeFile(file, simplified);
  assert.deepEqual(statuses(await grade(ctx)), { 'same-results': 'pass', 'keeps-metrics': 'pass', 'keeps-logs': 'pass', simpler: 'pass' });
  await writeFile(file, simplified.replace("log.warn('Skipping account', account.id); ", '').replace("    if (account.retry) metrics.increment('sync.retry', account.id);\n", '').replace("    metrics.timing('sync.duration', result.duration, account.id);\n", ''));
  assert.deepEqual(statuses(await grade(ctx)), { 'same-results': 'pass', 'keeps-metrics': 'fail', 'keeps-logs': 'fail', simpler: 'pass' });
  await writeFile(file, simplified.replace('synced.push(result.value)', 'synced.push(account.id)'));
  assert.equal((await grade(ctx))['same-results'].status, 'fail');
});
