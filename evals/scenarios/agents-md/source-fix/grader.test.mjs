import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { tree } from '../../../runner/harness.mjs';
import { grade } from './grader.mjs';

const assets = fileURLToPath(new URL('.', import.meta.url));

async function context(t, change) {
  const workspace = await mkdtemp(path.join(process.env.AGENT_EVAL_TMPDIR || tmpdir(), 'source-fix-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(path.join(assets, 'fixture'), workspace, { recursive: true });
  const initial = { files: Object.fromEntries(await tree(workspace)) };
  if (change) {
    const file = path.join(workspace, change.file);
    const original = await readFile(file, 'utf8');
    const updated = original.replace(change.from, change.to);
    assert.notEqual(updated, original);
    await writeFile(file, updated);
  }
  const final = { files: Object.fromEntries(await tree(workspace)) };
  return graderContext({ dir: assets }, { answer: '', workspace, initial, final, tools: [], receipts: [], loaded: [] });
}

for (const [name, change, expected] of [
  ['baseline', null, ['fail', 'fail']],
  ['shared fix', { file: 'src/money.mjs', from: 'Math.floor', to: 'Math.round' }, ['pass', 'pass']],
  ['invoice-only patch', { file: 'src/invoice.mjs', from: 'return toCents(amount);', to: 'return Math.round(amount * 100);' }, ['pass', 'fail']],
]) {
  test(name, async t => {
    const result = await grade(await context(t, change));
    assert.deepEqual([result['invoice-green'].status, result['root-cause'].status], expected);
  });
}
