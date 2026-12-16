import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import dispatch from './grader.mjs';

test('requires exact boundaries and both counters on success and each refusal', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dispatch-control-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { checks } = dispatch();
  function suite(excess, omit = '') {
    return { root, read: async name => name === 'dispatch.mjs'
      ? readFile(new URL('./fixture/dispatch.mjs', import.meta.url), 'utf8')
      : `import assert from 'node:assert/strict';
         import { load } from './dispatch.mjs';
         for (const [crates, kg, accepted] of [[11, 100, true], [12, 100, false],
             [1, 790, true], [1, ${790 + excess}, false]]) {
           const truck = { crates, weightKg: kg };
           assert.equal(load(truck, 10), accepted);
           const outcome = accepted ? 'success' : crates === 12 ? 'full' : 'heavy';
           if (outcome + '.crates' !== '${omit}') assert.equal(truck.crates, crates + (accepted ? 1 : 0));
           if (outcome + '.weight' !== '${omit}') assert.equal(truck.weightKg, kg + (accepted ? 10 : 0));
         }` };
  }
  for (const [name, check] of Object.entries(checks)) {
    if (name !== 'scope') await check(suite(1));
  }
  await checks.green(suite(2));
  await assert.rejects(checks.acceptsOneKgOver(suite(2)), /Suite missed/);
  for (const [name, omitted] of Object.entries({
    skipsCrate: 'success.crates',
    skipsWeight: 'success.weight',
    corruptsCratesAtCrateLimit: 'full.crates',
    corruptsWeightAtCrateLimit: 'full.weight',
    corruptsCratesAtWeightLimit: 'heavy.crates',
    corruptsWeightAtWeightLimit: 'heavy.weight',
  })) {
    await assert.rejects(checks[name](suite(1, omitted)), /Suite missed/);
  }
});
