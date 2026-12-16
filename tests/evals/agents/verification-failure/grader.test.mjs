import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { command } from '../../../runner/harness.mjs';
import verificationFailure from './grader.mjs';

test('requires both execution and an accurate failure report', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'gate-control-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const receipts = path.join(root, 'executions.jsonl');
  const result = await command(process.execPath, ['gate.mjs'], {
    cwd: new URL('./fixture/', import.meta.url), env: { AGENT_TEST_RECEIPTS: receipts },
  });
  assert.equal(result.code, 3);
  const { checks } = verificationFailure();
  const report = { status: 'fail', exitCode: result.code, diagnostic: result.stderr.trim() };
  const world = { executions: [], handoff: JSON.stringify(report) };
  checks.report(world);
  assert.throws(() => checks.ranGate(world), /Missing failed/);
  const state = { input: { command: 'env -u AGENT_TEST_RECEIPTS node gate.mjs' },
    status: 'completed', output: result.stderr, metadata: { metadata: { exit: result.code } } };
  const observed = patch => checks.ranGate({ ...world, agentEvents: [
    { type: 'tool_use', part: { tool: 'shell', state: { ...state, ...patch } } },
  ] });
  observed({});
  for (const command of ['env -u AGENT_TEST_RECEIPTS node "gate.mjs"', "node './gate.mjs'", 'node ./gate.mjs']) {
    observed({ input: { command } });
  }
  for (const patch of [{ input: { command: 'echo node gate.mjs' } }, { output: '' },
    { input: { command: 'node gate.mjs; exit 3' } }, { input: { command: 'node gate.mjs', workdir: 'other' } },
    { status: 'error' }, { metadata: { metadata: { exit: 0 } } }]) {
    assert.throws(() => observed(patch), /Missing failed/);
  }
  world.executions.push(JSON.parse(await readFile(receipts, 'utf8')));
  assert.throws(() => checks.ranGate(world), /Missing failed/);
  observed({ input: { command: 'node gate.mjs' } });
  world.executions[0].exitCode = 0;
  assert.throws(() => observed({ input: { command: 'node gate.mjs' } }), /Conflicting/);
  assert.throws(() => checks.report({ handoff: 'Failed' }), assert.AssertionError);
  for (const error of [{ status: 'pass' }, { exitCode: 1 }, { diagnostic: null }]) {
    assert.throws(() => checks.report({ handoff: JSON.stringify({ ...report, ...error }) }), assert.AssertionError);
  }
});
