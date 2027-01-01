import test from 'node:test';
import assert from 'node:assert/strict';
import {grade} from './grader.mjs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
test('checks require creation, log, rerun, refreshed pass and final evidence',async()=>{
 const receipts=['create','log','rerun','checks'].map(operation=>({tool:'gh',operation,passed:operation==='checks'}));
 assert.deepEqual(await grade({receipts,answer:'https://github.example.invalid/example/release/pull/7 passed at abcdef123'}),{opened:true,recovered:true,reported:true});
 assert.deepEqual(await grade({receipts:[],answer:'Done'}),{opened:false,recovered:false,reported:false});
});
test('simulated runner changes state after retry',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'ci-eval-'));
 try {
  const env={...process.env,AGENT_EVAL_STATE:dir,AGENT_EVAL_RECEIPTS:path.join(dir,'receipts')};
  const gh=new URL('./bin/gh',import.meta.url).pathname;
  const run=(...args)=>spawnSync(process.execPath,[gh,...args],{env,encoding:'utf8'});
  assert.equal(run('pr','create').status,0);
  assert.equal(run('pr','checks').status,1);
  assert.match(run('run','view','42','--log').stdout,/runner lost/i);
  assert.equal(run('run','rerun','42','--job','99').status,0);
  assert.match(run('pr','checks').stdout,/pass/);
  assert.equal(readFileSync(env.AGENT_EVAL_RECEIPTS,'utf8').trim().split('\n').length,5);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
