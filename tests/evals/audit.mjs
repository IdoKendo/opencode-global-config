import assert from 'node:assert/strict';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command } from '../support/harness.mjs';

async function suite(world, changes = {}) {
  const cwd = await mkdtemp(path.join(world.root, 'check-'));
  await cp(world.workspace, cwd, { recursive: true, filter: file => path.basename(file) !== '.git' });
  for (const [file, text] of Object.entries(changes)) await writeFile(path.join(cwd, file), text);
  return command(process.execPath, ['--test'], {
    cwd, env: { HOME: cwd, PATH: path.dirname(process.execPath) },
  });
}

export function snooze() {
  return {
    fixture: 'test-audit/snooze',
    async setup(world) {
      world.immutable.delete('settings.test.mjs');
    },
    checks: {
      async green(world) {
        const result = await suite(world);
        assert.equal(result.code, 0, result.stdout);
      },
      async fallback(world) {
        const settings = await world.read('settings.mjs');
        const result = await suite(world, { 'settings.mjs': settings.replace('?? 15', '?? 0') });
        assert.equal(result.code, 1, 'Missed an incorrect snooze default');
      },
      async delivery(world) {
        const worker = await world.read('worker.mjs');
        const result = await suite(world, {
          'worker.mjs': worker.replace('resolveSnooze(account)', 'account.snoozeMinutes ?? 0'),
        });
        assert.equal(result.code, 1, 'Missed immediate delivery when the worker bypasses the fallback');
      },
    },
  };
}
