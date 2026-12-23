import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import models from '../../models.json' with { type: 'json' };

test('OpenCode matches models.json (run npm run models:sync to repair drift)', () => {
  const { model, agents } = JSON.parse(readFileSync('opencode.json'));
  for (const role of ['groupLead', 'teamLead', 'engineer']) assert.match(models[role], /^[\w.-]+\/[\w.-]+$/);
  assert.equal(model, models.groupLead);
  for (const role of ['general', 'explore']) {
    assert.equal(agents[role].model, models.engineer, role);
  }
});

test('sync preserves unrelated settings and rejects invalid upgrades without replacing the last valid config', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'model-sync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const config = join(cwd, 'opencode.json');
  writeFileSync(config, JSON.stringify({ agents: { general: { steps: 5 } }, plugins: ['example'] }));
  const sync = engineer => {
    writeFileSync(join(cwd, 'models.json'), JSON.stringify({
      groupLead: 'example/main', teamLead: 'example/worker', engineer,
    }));
    return spawnSync(process.execPath, [resolve('scripts/sync-models.mjs')], { cwd, encoding: 'utf8', timeout: 5000 });
  };
  const result = sync('example/child');
  assert.equal(result.status, 0, result.stderr);
  const valid = readFileSync(config, 'utf8');
  assert.deepEqual(JSON.parse(valid), {
    model: 'example/main', plugins: ['example'],
    agents: { general: { steps: 5, model: 'example/child' }, explore: { model: 'example/child' } },
  });
  assert.notEqual(sync('invalid').status, 0);
  assert.equal(readFileSync(config, 'utf8'), valid);
});

test('a worker model upgrade routes the prompt only to a matching session', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'worker routing '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const launcher = 'skills/workmux/worker.sh';
  mkdirSync(join(cwd, 'skills/workmux'), { recursive: true });
  copyFileSync(launcher, join(cwd, launcher));
  writeFileSync(join(cwd, 'models.json'), JSON.stringify({ ...models, teamLead: 'example/worker-next' }));
  const prompt = 'Review "$HOME".\nReport results.';
  writeFileSync(join(cwd, 'my task'), prompt);
  writeFileSync(join(cwd, 'opencode'), `#!/bin/bash
if [[ "$1" == api ]]; then
  echo "$5" > request.json
  echo "$RESPONSE"
else
  printf '%s\\0' "$@"
fi
`, { mode: 0o755 });
  const launch = id => spawnSync('bash', [launcher, 'my task'], {
    cwd, encoding: 'utf8', timeout: 5000,
    env: { PATH: cwd + ':' + process.env.PATH,
      RESPONSE: JSON.stringify({ data: { id: 'ses_new', model: { providerID: 'example', id } } }) },
  });
  const result = launch('worker-next');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'request.json'))).model,
    { providerID: 'example', id: 'worker-next' });
  assert.deepEqual(result.stdout.split('\0'), ['--session', 'ses_new', '--prompt', prompt, '']);
  const mismatch = launch('worker-next-fast');
  assert.notEqual(mismatch.status, 0);
  assert.equal(mismatch.stdout, '');
});
