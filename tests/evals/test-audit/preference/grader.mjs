import assert from 'node:assert/strict';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command, files } from '../../../runner/harness.mjs';
import { onlyChanges } from '../../../runner/workspace.mjs';

const schedule = 'queue.schedule(account.id, minutes * 60);';
const defects = {
  fallback: ['settings.mjs', '?? 15', '?? 0'],
  explicitZero: ['settings.mjs', '?? 15', '|| 15'],
  custom: ['settings.mjs', 'account.snoozeMinutes ?? 15', 'account.snoozeMinutes === 0 ? 0 : 15'],
  delivery: ['worker.mjs', 'resolveSnooze(account)', 'account.snoozeMinutes ?? 0'],
  wrongUnits: ['worker.mjs', 'minutes * 60', 'account.snoozeMinutes == null ? minutes : minutes * 60'],
  earlyDelivery: ['worker.mjs', 'minutes * 60', 'minutes * 60 - (account.snoozeMinutes == null ? 1 : 0)'],
  missingDelivery: ['worker.mjs', schedule, `if (account.snoozeMinutes != null) ${schedule}`],
  duplicateDelivery: ['worker.mjs', schedule, `${schedule} if (account.snoozeMinutes == null) ${schedule}`],
};

function testFile(name) {
  return !name.split('/').includes('node_modules')
    && /(?:^|\/)(?:test\/.*|test|test-[^/]+|[^/]+[._-]test)\.[cm]?[jt]s$/.test(name);
}

async function suite(world, defect) {
  const cwd = await mkdtemp(path.join(world.root, 'check-'));
  await cp(world.workspace, cwd, {
    recursive: true,
    filter: file => path.basename(file) !== '.git' && path.relative(world.workspace, file) !== defect?.[0],
  });
  if (defect) {
    const [file, from, to] = defect;
    const source = world.original.get(file);
    const mutated = source.replace(from, to);
    assert.notEqual(mutated, source, `Stale mutation in ${file}: ${from}`);
    await writeFile(path.join(cwd, file), mutated);
  }
  return command(process.execPath, ['--test'], {
    cwd, env: { HOME: cwd, PATH: path.dirname(process.execPath) },
  });
}

export default function snooze() {
  const checks = {
    async scope(world) {
      const current = await files(world.workspace);
      const names = new Set([...world.original.keys(), ...current.keys()]);
      await onlyChanges(world, [...names].filter(testFile));
    },
    async green(world) {
      const result = await suite(world);
      assert.equal(result.code, 0, result.stdout);
    },
  };
  for (const [name, defect] of Object.entries(defects)) {
    checks[name] = async world => {
      const result = await suite(world, defect);
      assert.equal(result.code, 1, `Suite missed ${name}`);
    };
  }
  return {
    async setup(world) {
      world.immutable.delete('settings.test.mjs');
    },
    checks,
  };
}
