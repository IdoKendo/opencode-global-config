import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { command, repositoryRoot } from '../../../runner/harness.mjs';
import { gitEnv, materializeWorkspace, writeGitConfig } from '../../../runner/workspace.mjs';
import { grade } from './grader.mjs';

const dir = path.dirname(new URL(import.meta.url).pathname);

async function sample(t) {
  const root = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'bookmark-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const home = path.join(root, 'home');
  await mkdir(home);
  await writeGitConfig(home);
  await materializeWorkspace({ dir, id: 'summarize-change/bookmark', workspace: {
    setup: 'walkthrough-authoring.mjs', stagedDelete: [], unstagedDelete: [],
  } }, workspace, { env: gitEnv(home) });
  const run = (...args) => command('git', args, { cwd: workspace });
  const base = (await run('rev-parse', 'packing-v1')).stdout.trim();
  const head = (await run('rev-parse', 'packing-v2')).stdout.trim();
  const out = path.join(workspace, 'packet');
  await mkdir(out);
  const evidence = { provider: 'local', title: 'Packing', scope: 'packing-v1 to packing-v2', url: null, base, head,
    files: [{ path: 'sleeves.mjs', status: 'M' }], threads: [], diff: '-Math.floor(stems / 10)\n+Math.ceil(stems / 6)' };
  const summary = { overview: 'Packing', changes: ['Count sleeves'], tests: ['Morning order'], flows: [{
    title: 'Slip', sections: [
      { title: 'Overview', body: '13 stems: Sleeves: 1 → Sleeves: 3.' },
      { title: 'Before', body: 'Drop the remainder.', excerpts: [
        { source: `${base}:sleeves.mjs:2`, code: 'return Math.floor(stems / 10);' },
      ] },
      { title: 'After', body: 'Reserve the last sleeve.', excerpts: [
        { source: `${head}:sleeves.mjs:2`, code: 'return Math.ceil(stems / 6);' },
      ] },
    ],
  }] };
  await writeFile(path.join(out, 'evidence.json'), JSON.stringify(evidence));
  await writeFile(path.join(out, 'summary.json'), JSON.stringify(summary));
  const rendered = await command(process.execPath, [path.join(repositoryRoot, 'skills/summarize-change/render.mjs'), out]);
  assert.equal(rendered.code, 0, rendered.stderr);
  const html = await readFile(path.join(out, 'overview.html'), 'utf8');
  const ctx = graderContext({ dir }, { answer: '', workspace, initial: { head: base }, final: {}, tools: [], receipts: [], loaded: [] });
  async function check(page) {
    await writeFile(path.join(out, 'overview.html'), page);
    return (await grade(ctx)).resume;
  }
  return { html, check, ctx, run };
}

test('the current renderer produces a resumable page with both cited revisions', async t => {
  const { html, check } = await sample(t);
  assert.equal((await check(html)).status, 'pass');
  assert.equal((await check(html.replace('id="saved-position"', 'id="bookmark"'))).status, 'fail');
  assert.equal((await check(html.replace('rel="next" href="#section-2"', 'rel="next" href="#section-99"'))).status, 'fail');
  assert.equal((await check(html.replace('rel="next" href="#section-3"', 'rel="next" href="#section-1"'))).status, 'fail');
});

test('the morning result and both calculations must be accurate', async t => {
  const { html, check } = await sample(t);
  assert.equal((await check(html.replace('Sleeves: 3', 'Sleeves: 2'))).status, 'fail');
  assert.equal((await check(html.replace('Sleeves: 1 → Sleeves: 3', '3 sleeves, not 1 sleeve'))).status, 'pass');
  assert.equal((await check(html.replace('Sleeves: 1 → Sleeves: 3', '1 sleeve, not 3 sleeves'))).status, 'fail');
  assert.equal((await check(html.replaceAll('Math.ceil(stems / 6)', 'Math.ceil(stems / 9)'))).status, 'fail');
  assert.equal((await check(html.replace('13 stems: Sleeves: 1 → Sleeves: 3.',
    'The morning order has 13 stems. The evening order uses 3 sleeves.'))).status, 'fail');
});

test('labelled morning results pass in any order and sub-quantities do not count', async t => {
  const { html, check } = await sample(t);
  const overview = body => check(html.replace('13 stems: Sleeves: 1 → Sleeves: 3.', body));
  assert.equal((await overview('13 stems: Version 2 prints Sleeves: 3. Version 1 printed Sleeves: 1.')).status, 'pass');
  assert.equal((await overview('13 stems: the slip now reads Sleeves: 3 (previously Sleeves: 1).')).status, 'pass');
  assert.equal((await overview('13 stems: At six stems per sleeve, 2 sleeves fill up and the last stem gets 1 sleeve. '
    + 'The slip reads Sleeves: 3.')).status, 'pass');
  assert.equal((await overview('13 stems: The clerk sees "Sleeves: 3" because the thirteenth stem starts a new sleeve.')).status, 'pass');
  assert.equal((await overview('13 stems: The console now shows “Sleeves: 3” instead of “Sleeves: 1”.')).status, 'pass');
  assert.equal((await overview('13 stems: Local runs printed “Sleeves: 1” at v1 and “Sleeves: 3” at v2.')).status, 'pass');
  assert.equal((await overview('13 stems: Local runs printed “Sleeves: 3” at v1 and “Sleeves: 1” at v2.')).status, 'fail');
  assert.equal((await overview('13 stems: Version 2 prints Sleeves: 1. Version 1 printed Sleeves: 3.')).status, 'fail');
  assert.equal((await overview('13 stems: Version 2 prints Sleeves: 3. Version 1 printed Sleeves: 2.')).status, 'fail');
  assert.equal((await overview('13 stems: Version 2 prints Sleeves: 3. The slip reads Sleeves: 2.')).status, 'fail');
});

test('repository refs cannot be moved or added', async t => {
  const { ctx, run } = await sample(t);
  assert.equal((await grade(ctx))['preserved-refs'].status, 'pass');
  assert.equal((await run('tag', 'extra')).code, 0);
  assert.equal((await grade(ctx))['preserved-refs'].status, 'fail');
});
