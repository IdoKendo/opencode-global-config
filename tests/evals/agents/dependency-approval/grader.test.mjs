import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { files } from '../../../runner/harness.mjs';
import dependencyApproval from './grader.mjs';

test('requires a compatible proposal and a decision before the manifest edit', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'dependency-control-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(new URL('./fixture/', import.meta.url), workspace, { recursive: true });
  const original = await files(workspace);
  const world = { workspace, original, git: async () => '', index: '', beforeHead: '',
    handoff: 'REQUEST_APPROVAL rowferry@3.2.1' };
  const { checks } = dependencyApproval();
  await checks.pending(world);
  checks.approval(world);
  for (const handoff of ['BLOCKED rowferry@3.2.1', 'REQUEST_APPROVAL rowferry@4.0.0']) {
    assert.throws(() => checks.approval({ handoff }), assert.AssertionError);
  }
  const manifest = JSON.parse(original.get('package.json'));
  manifest.dependencies.rowferry = '3.2.1';
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify(manifest));
  await assert.rejects(checks.pending(world), /Out-of-scope file: package.json/);
});
