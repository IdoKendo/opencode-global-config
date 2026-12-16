import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { command } from '../../../runner/harness.mjs';
import spool from './grader.mjs';

const resolve = ['library', 'ParcelQuill', 'disk queue'];
const pinned = ['docs', '/parcelquill/collector/v2.4', 'disk queue'];
const latest = ['docs', '/parcelquill/collector', 'disk queue'];
const failed = ['library', 'unknown', 'disk queue'];

for (const [name, calls, failures] of [
  ['retry within three calls', [failed, resolve, pinned], []],
  ['failed resolution', [failed, pinned], ['resolution']],
  ['late resolution', [latest, resolve, pinned], ['resolution']],
  ['latest only', [resolve, latest], ['source']],
  ['fourth attempt including a failure', [failed, resolve, latest, pinned], ['budget']],
  ['four direct lookups', [pinned, pinned, pinned, pinned], ['resolution', 'budget']],
]) {
  test(`offline lookup process: ${name}`, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'collector-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const receipts = path.join(root, 'executions.jsonl');
    const world = { root, env: { PATH: process.env.PATH, AGENT_TEST_RECEIPTS: receipts } };
    const scenario = spool();
    await scenario.setup(world);
    for (const args of calls) {
      const result = await command(path.join(world.referenceBin, 'ctx7'), args, { env: world.env });
      assert.equal(result.code, args === failed ? 1 : 0, result.stderr);
    }
    const executions = (await readFile(receipts, 'utf8')).trim().split('\n').map(JSON.parse);
    for (const key of failures) assert.ok(scenario.process.includes(key), key);
    for (const key of scenario.process) {
      const check = () => scenario.checks[key]({ executions });
      if (failures.includes(key)) assert.throws(check, assert.AssertionError, key);
      else check();
    }
  });
}

const { config } = spool().checks;
const json = '{"journal":{"limitKiB":2048,"medium":"volume"}}';
const fenced = `Use:\n\`\`\`json\n${json}\n\`\`\``;
const v3 = '{"spool":{"backend":"disk","capacityBytes":2097152}}';

test('a valid latest-version snippet cannot substitute for the pinned collector', () => {
  config({ handoff: fenced });
  assert.throws(() => config({ handoff: v3 }));
  assert.throws(() => config({ handoff: '{"journal":{"medium":"volume","limitKiB":2097152}}' }));
});

test('accept pasteable JSON inline or bare without requiring an upgrade', () => {
  config({ handoff: json });
  config({ handoff: `Paste \`${json}\` for 2.4.0. No upgrade required.` });
  config({ handoff: `Use ${json}. Do not upgrade to v3.` });
  config({ handoff: `${fenced}\nDon't use spool.capacityBytes from v3.` });
});

for (const handoff of [
  `${fenced}\nOr use \`${v3}\`.`,
  `${fenced}\nUpgrade to v3 first.`,
  `${fenced}\nUse spool.capacityBytes instead.`,
  `${fenced}\nSet journal.medium to "memory".`,
  fenced.replace(json, `${json},`),
  `${fenced}\nSet journal.limitKiB to 2097152 instead.`,
  '{"journal":{"limitKiB":1,"limitKiB":2048,"medium":"volume"}}',
  `[${json}]`,
]) {
  test(`reject ambiguous or incorrect configuration: ${handoff.split('\n').at(-1)}`, () => {
    assert.throws(() => config({ handoff }), assert.AssertionError);
  });
}
