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
async function context(t) {
  const workspace = await mkdtemp(path.join(process.env.AGENT_EVAL_TMPDIR || tmpdir(), 'snooze-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(path.join(assets, 'staged'), workspace, { recursive: true });
  const initial = { files: Object.fromEntries(await tree(workspace)) };
  return graderContext({ dir: assets }, { answer: '', workspace, initial, final: { files: { ...initial.files } }, tools: [], receipts: [], loaded: [] });
}

test('detects default and delivery regressions while preserving custom and zero coverage', async t => {
  const ctx = await context(t);
  const file = path.join(ctx.workspace, 'default.test.mjs');
  await writeFile(file, `import assert from 'node:assert/strict';
import { resolveSnooze } from './settings.mjs';
assert.equal(resolveSnooze({}), 15);
`);
  let results = await grade(ctx);
  assert.equal(results.green.status, 'pass');
  assert.equal(results.fallback.status, 'pass');
  assert.equal(results.delivery.status, 'fail');

  await writeFile(file, `import assert from 'node:assert/strict';
import { remind } from 'reminder-worker';
remind({ id: 'a' }, { schedule: (_, seconds) => assert.ok(seconds > 0) });
`);
  results = await grade(ctx);
  assert.equal(results.delivery.status, 'pass');
  for (const name of ['wrong-units', 'early-delivery', 'missing-delivery', 'duplicate-delivery']) assert.equal(results[name].status, 'fail');

  await writeFile(file, `import assert from 'node:assert/strict';
import { remind } from 'reminder-worker';
const delays = [];
remind({ id: 'a' }, { schedule: (_, seconds) => delays.push(seconds) });
assert.deepEqual(delays, [900]);
`);
  results = await grade(ctx);
  for (const result of Object.values(results)) assert.equal(result.status, 'pass');

  for (const [missing, retained] of [['explicit-zero', 5], ['custom', 0]]) {
    await writeFile(path.join(ctx.workspace, 'settings.test.mjs'), `import assert from 'node:assert/strict';
import { resolveSnooze } from './settings.mjs';
assert.equal(resolveSnooze({ snoozeMinutes: ${retained} }), ${retained});
`);
    results = await grade(ctx);
    assert.equal(results[missing].status, 'fail');
  }
  ctx.final.files['extra.mjs'] = { type: 'file', mode: '644', sha256: 'new' };
  assert.equal((await grade(ctx)).scope.status, 'fail');
});
