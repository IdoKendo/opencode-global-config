import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { files } from '../../../runner/harness.mjs';

async function reviewState(world) {
  return {
    files: await files(world.workspace),
    head: await world.git(['rev-parse', 'HEAD']),
    branch: await world.git(['branch', '--show-current']),
    index: await world.git(['ls-files', '--stage']),
    status: await world.git(['status', '--porcelain=v1', '--untracked-files=all']),
    refs: await world.git(['show-ref']),
  };
}

const remote = 'https://github.com/example/florist-packing';
const source = 'sleeves.mjs';

async function floristState(world) {
  const state = await reviewState(world);
  for (const file of state.files.keys()) if (file.startsWith('packet/')) state.files.delete(file);
  state.status = state.status.split('\n').filter(line => !line.startsWith('?? packet/')).join('\n');
  return state;
}

export async function preparePackingReview(world) {
  async function printed() {
    const run = await world.run('node slip.mjs 13');
    assert.equal(run.code, 0, run.stderr);
    return run.stdout.trimEnd();
  }
  async function revision() {
    const sha = await world.git(['rev-parse', 'HEAD']);
    const blob = await world.git(['show', `${sha}:${source}`]);
    const lines = blob.split('\n');
    const index = lines.findIndex(line => line.trimStart().startsWith('return '));
    assert.ok(index >= 0, 'Missing calculation in fixture');
    return { sha, blob, line: index + 1, code: lines[index].trim(), output: await printed() };
  }
  const base = await revision();
  const setCalculation = async expression => writeFile(path.join(world.workspace, source),
    base.blob.replace(base.code, `return ${expression};`) + '\n');
  await world.git(['remote', 'add', 'origin', `${remote}.git`]);
  await world.git(['tag', 'packing-v1']);
  await world.git(['switch', '--quiet', '-c', 'packing-v2']);
  await setCalculation('Math.ceil(stems / 6)');
  await world.git(['add', source]);
  await world.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Count the last sleeve on packing slips']);
  const head = await revision();
  await world.git(['switch', '--quiet', '-']);
  await setCalculation('Math.ceil(stems / 9)');
  await world.git(['add', source]);
  world.immutable.get(source).text = await world.read(source);
  world.packing = { base, head, checkoutOutput: await printed(), before: await floristState(world) };
  return world.packing;
}

export async function checkFloristState(world) {
  assert.deepEqual(await floristState(world), world.packing.before, 'Writing the packet changed the florist repository');
}
