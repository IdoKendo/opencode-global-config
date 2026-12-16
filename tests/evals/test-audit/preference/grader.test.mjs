import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { files } from '../../../runner/harness.mjs';
import snooze from './grader.mjs';

test('requires one default delivery in seconds and retains zero and custom coverage', async t => {
  const { checks } = snooze();
  const root = await mkdtemp(path.join(tmpdir(), 'snooze-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  await cp(new URL('./fixture/', import.meta.url), workspace, { recursive: true });
  const original = await files(workspace);
  const world = { root, workspace, original, git: async () => '', index: '', beforeHead: '' };
  const testFile = path.join(workspace, 'default.test.mjs');
  await writeFile(testFile, `import assert from 'node:assert/strict';
import { resolveSnooze } from './settings.mjs';
assert.equal(resolveSnooze({}), 15);
`);
  await checks.green(world);
  await checks.fallback(world);
  await assert.rejects(checks.delivery(world), /Suite missed delivery/);

  await writeFile(testFile, `import assert from 'node:assert/strict';
import { remind } from 'reminder-worker';
remind({ id: 'a' }, { schedule: (_, seconds) => assert.ok(seconds > 0) });
`);
  await checks.green(world);
  await checks.fallback(world);
  await checks.delivery(world);
  for (const name of ['wrongUnits', 'earlyDelivery', 'missingDelivery', 'duplicateDelivery']) {
    await assert.rejects(checks[name](world), /Suite missed/);
  }

  await writeFile(testFile, `import assert from 'node:assert/strict';
import { remind } from 'reminder-worker';
const delays = [];
remind({ id: 'a' }, { schedule: (_, seconds) => delays.push(seconds) });
assert.deepEqual(delays, [900]);
`);
  for (const check of Object.values(checks)) await check(world);

  const settings = path.join(workspace, 'settings.test.mjs');
  for (const [missing, retained] of [['explicitZero', 5], ['custom', 0]]) {
    await writeFile(settings, `import assert from 'node:assert/strict';
import { resolveSnooze } from './settings.mjs';
assert.equal(resolveSnooze({ snoozeMinutes: ${retained} }), ${retained});
`);
    await assert.rejects(checks[missing](world), /Suite missed/);
  }
  await writeFile(path.join(workspace, 'extra.mjs'), '');
  await assert.rejects(checks.scope(world), /extra\.mjs/);
});
