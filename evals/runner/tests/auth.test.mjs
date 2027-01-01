import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AuthError, claudeWrapper, verifyAuth } from '../runtime.mjs';

test('the Claude wrapper gives Claude Code the host plan login and removes every other credential', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'claude-wrapper-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fake = path.join(dir, 'claude');
  await writeFile(fake, '#!/bin/sh\nenv\n', { mode: 0o755 });
  const previous = process.env.OPENCODE_CLAUDE_PATH;
  process.env.OPENCODE_CLAUDE_PATH = fake;
  t.after(() => { if (previous === undefined) delete process.env.OPENCODE_CLAUDE_PATH; else process.env.OPENCODE_CLAUDE_PATH = previous; });
  const output = spawnSync(await claudeWrapper(dir), [], { encoding: 'utf8', env: {
    PATH: process.env.PATH, ANTHROPIC_API_KEY: 'sk-ant-api', ANTHROPIC_BASE_URL: 'http://proxy', CLAUDE_CODE_OAUTH_TOKEN: 'token', CLAUDE_CODE_USE_BEDROCK: '1',
  } }).stdout;
  const seen = Object.fromEntries(output.trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  assert.equal(seen.HOME, homedir());
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK']) assert.equal(seen[name], undefined, name);
});

test('CI refuses subscription auth before reading any login, and API-key mode is OpenAI only', async () => {
  for (const host of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }]) {
    await assert.rejects(verifyAuth({ auth: 'subscription', model: 'openai/m', host }), { name: 'AuthError', message: /CI requires --auth api-key/ });
  }
  await assert.rejects(verifyAuth({ auth: 'api-key', model: 'claude-agent/opus', host: { OPENAI_API_KEY: 'k' } }), AuthError);
  await assert.rejects(verifyAuth({ auth: 'api-key', model: 'openai/m', host: { CI: 'true' } }), /Set OPENAI_API_KEY/);
  assert.deepEqual(await verifyAuth({ auth: 'api-key', model: 'openai/m', host: { CI: 'true', OPENAI_API_KEY: ' k ' } }),
    { mechanism: 'api-key', env: { OPENAI_API_KEY: 'k' } });
});
