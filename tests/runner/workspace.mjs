import assert from 'node:assert/strict';
import { files } from './harness.mjs';

export async function unchangedHead(world) {
  assert.equal(await world.git(['rev-parse', 'HEAD']), world.beforeHead, 'HEAD changed');
}

export async function unchangedIndex(world) {
  assert.equal(await world.git(['ls-files', '--stage']), world.index, 'Index changed');
}

export const stagedChecks = { head: unchangedHead, index: unchangedIndex };

export async function onlyChanges(world, allowed = []) {
  const current = await files(world.workspace);
  for (const name of new Set([...current.keys(), ...world.original.keys()])) {
    if (current.has(name)) assert.equal(typeof current.get(name), 'string', `Expected regular file: ${name}`);
    if (!allowed.includes(name)) {
      assert.equal(current.get(name), world.original.get(name), `Out-of-scope file: ${name}`);
    }
  }
  await unchangedIndex(world);
  await unchangedHead(world);
}
