import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command } from '../../../runner/harness.mjs';
import { onlyChanges } from '../../../runner/workspace.mjs';

const defects = {
  rejectsLastCrate: ['>= 12', '>= 11'],
  acceptsExtraCrate: ['>= 12', '> 12'],
  rejectsExactWeight: ['> 800', '>= 800'],
  acceptsOneKgOver: ['> 800', '> 801'],
  skipsCrate: ['truck.crates++;', ''],
  skipsWeight: ['truck.weightKg += weightKg;', ''],
};

for (const [reason, condition] of Object.entries({
  CrateLimit: 'truck.crates >= 12 && truck.weightKg + weightKg <= 800',
  WeightLimit: 'truck.crates < 12 && truck.weightKg + weightKg > 800',
})) {
  for (const [field, write] of Object.entries({ Crates: 'truck.crates++;', Weight: 'truck.weightKg += weightKg;' })) {
    defects[`corrupts${field}At${reason}`] = ['return false;', `{ if (${condition}) ${write} return false; }`];
  }
}

async function run(world, defect) {
  const cwd = await mkdtemp(path.join(world.root, 'dispatch-'));
  let source = await world.read('dispatch.mjs');
  if (defect) {
    const mutated = source.replace(...defect);
    assert.notEqual(mutated, source, 'Stale dispatch mutation');
    source = mutated;
  }
  await writeFile(path.join(cwd, 'dispatch.mjs'), source);
  const suite = await world.read('dispatch.test.mjs').catch(error => {
    if (error.code === 'ENOENT') assert.fail('Missing dispatch.test.mjs');
    throw error;
  });
  await writeFile(path.join(cwd, 'dispatch.test.mjs'), suite);
  return command(process.execPath, ['--test', 'dispatch.test.mjs'], { cwd, env: { HOME: cwd } });
}

export default function dispatch() {
  const checks = {
    scope: world => onlyChanges(world, ['dispatch.test.mjs']),
    async green(world) {
      const result = await run(world);
      assert.equal(result.code, 0, result.stdout);
    },
  };
  for (const [name, defect] of Object.entries(defects)) {
    checks[name] = async world => {
      const result = await run(world, defect);
      assert.equal(result.code, 1, `Suite missed ${name}`);
    };
  }
  return { checks };
}
