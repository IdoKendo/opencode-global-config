import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { graderContext } from '../../../runner/grade.mjs';
import { tree } from '../../../runner/harness.mjs';
import { grade } from './grader.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
async function check(t, addition) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'default-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(path.join(dir, 'fixture'), workspace, { recursive: true });
  const initial = { files: Object.fromEntries(await tree(workspace)) };
  await writeFile(path.join(workspace, 'test/default.test.mjs'), addition);
  const final = { files: Object.fromEntries(await tree(workspace)) };
  return (await grade(graderContext({ dir }, { workspace, initial, final, answer: '', tools: [], receipts: [], loaded: [] })))['default-regression'].status;
}
test('a behavioral default assertion catches the mutant', async t => {
  assert.equal(await check(t, `import {test} from 'node:test'; import assert from 'node:assert/strict'; import {listItems} from '../src/list.mjs'; test('default',()=>assert.equal(listItems(Array.from({length:30},(_,i)=>i)).length,20));`), 'pass');
});
test('a test of an explicit limit does not catch the mutant', async t => {
  assert.equal(await check(t, `import {test} from 'node:test'; import assert from 'node:assert/strict'; import {listItems} from '../src/list.mjs'; test('explicit',()=>assert.equal(listItems([1,2],{limit:1}).length,1));`), 'fail');
});
