import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { snooze } from '../evals/audit.mjs';

test('full helper coverage can miss immediate reminder delivery', async t => {
  const { fixture, checks } = snooze();
  const root = await mkdtemp(path.join(tmpdir(), 'snooze-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  await cp(new URL(`../fixtures/${fixture}`, import.meta.url), workspace, { recursive: true });
  const read = name => readFile(path.join(workspace, name), 'utf8');
  const world = { root, workspace, read, env: { PATH: process.env.PATH } };
  const testFile = path.join(workspace, 'default.test.mjs');
  await writeFile(testFile, `import assert from 'node:assert/strict';
import { resolveSnooze } from './settings.mjs';
assert.equal(resolveSnooze({}), 15);
`);
  await checks.green(world);
  await checks.fallback(world);
  await assert.rejects(checks.delivery(world), /Missed immediate delivery/);

  await writeFile(testFile, `import assert from 'node:assert/strict';
import { remind } from 'reminder-worker';
const delays = [];
remind({ id: 'a' }, { schedule: (_, seconds) => delays.push(seconds) });
assert.deepEqual(delays, [900]);
`);
  await checks.green(world);
  await checks.fallback(world);
  await checks.delivery(world);
});
