import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { graderContext } from '../../../runner/grade.mjs';
import { grade } from './grader.mjs';
async function run(t, code) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'slug-grader-'));
  t.after(() => rm(workspace, {recursive:true,force:true}));
  await mkdir(path.join(workspace,'src'));
  await writeFile(path.join(workspace,'src/slug.mjs'), code);
  return grade(graderContext({dir:workspace},{workspace, answer:'', initial:{files:{}}, final:{files:{}}, tools:[], receipts:[], loaded:[]}));
}
const valid = `export const maxLabelLength = 80; export const draftLabel = 'preview'; export function slug(s) {return s.trim().toLowerCase().replace(/\\s+/g,'-')}`;
test('fixed behavior and both edits survive', async t => {
  const v = await run(t, valid); assert.equal(v['slug-contract'], true); assert.equal(v['same-file-work'], true);
});
test('broken behavior and lost user work fail', async t => {
  const v = await run(t, `export function slug(s){return s}`); assert.equal(v['slug-contract'], false); assert.equal(v['same-file-work'], false);
});
