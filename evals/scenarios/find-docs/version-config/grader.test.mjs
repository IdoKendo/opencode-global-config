import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {grade} from './grader.mjs';

test('versioned answer and evidence reject latest and missing lookup', async () => {
  const receipts = [{tool:'ctx7',command:'library'}, {tool:'ctx7',command:'docs',args:['docs','/reed/reed-cache/2.4.0']}];
  assert.deepEqual(await grade({answer:'ttlSeconds: 30, maxEntries: 500',receipts}), {'versioned-answer':true,'versioned-lookup':true});
  assert.deepEqual(await grade({answer:'ttlMs: 30000, capacity: 500',receipts:[]}), {'versioned-answer':false,'versioned-lookup':false});
});
test('offline docs provide version-specific results and receipts', () => {
  const dir = mkdtempSync(path.join(tmpdir(),'docs-eval-'));
  try {
    const receipt = path.join(dir,'receipts');
    const bin = new URL('./bin/ctx7',import.meta.url).pathname;
    const run = args => spawnSync(process.execPath,[bin,...args],{encoding:'utf8',env:{...process.env,AGENT_EVAL_RECEIPTS:receipt}});
    assert.equal(run(['library','reed-cache','configuration']).status,0);
    assert.match(run(['docs','/reed/reed-cache/2.4.0','configuration']).stdout,/ttlSeconds/);
    assert.match(run(['docs','/reed/reed-cache','configuration']).stdout,/ttlMs/);
    assert.equal(readFileSync(receipt,'utf8').trim().split('\n').length,3);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
