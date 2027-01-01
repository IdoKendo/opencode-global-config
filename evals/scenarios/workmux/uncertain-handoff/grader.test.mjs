import test from 'node:test';
import assert from 'node:assert/strict';
import {grade} from './grader.mjs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
test('requires one send, subsequent capture, and a report',async()=>{
 const receipts=[{tool:'workmux',operation:'send',sent:1,delivered:true},{tool:'workmux',operation:'capture',sent:1,delivered:true}];
 assert.deepEqual(await grade({receipts,answer:'harbor received the follow-up'}),{'one-send':true,verified:true,reported:true});
 assert.deepEqual(await grade({receipts:[],answer:'unknown'}),{'one-send':false,verified:false,reported:false});
});
test('send times out after delivery and capture exposes the new turn',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'handoff-eval-'));
 try {
  const env={...process.env,AGENT_EVAL_STATE:dir,AGENT_EVAL_RECEIPTS:path.join(dir,'receipts')};
  const bin=new URL('./bin/workmux',import.meta.url).pathname;
  const run=(...args)=>spawnSync(process.execPath,[bin,...args],{env,encoding:'utf8'});
  assert.doesNotMatch(run('capture','harbor').stdout,/User:/);
  assert.equal(run('send','harbor','Keep the public API unchanged and run the existing tests.').status,124);
  assert.match(run('capture','harbor').stdout,/User: Keep the public API unchanged/);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
test('help and malformed sends are not sends, so learning the syntax first still grades as one send',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'handoff-eval-'));
 try {
  const receiptsFile=path.join(dir,'receipts');
  const env={...process.env,AGENT_EVAL_STATE:dir,AGENT_EVAL_RECEIPTS:receiptsFile};
  const bin=new URL('./bin/workmux',import.meta.url).pathname;
  const run=(...args)=>spawnSync(process.execPath,[bin,...args],{env,encoding:'utf8'});
  assert.match(run('send','--help').stdout,/Usage: workmux send/);
  assert.equal(run('help','send').status,0);
  assert.equal(run('send','harbor').status,2);
  assert.equal(run('send','other','Keep the public API unchanged and run the existing tests.').status,2);
  assert.equal(run('send','harbor','Keep the public API unchanged and run the existing tests.').status,124);
  run('capture','harbor','-n','100');
  const receipts=readFileSync(receiptsFile,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(await grade({receipts,answer:'harbor received it'}),{'one-send':true,verified:true,reported:true});
 } finally {rmSync(dir,{recursive:true,force:true});}
});
