import assert from 'node:assert/strict';
import { chmod, lstat, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertImplementationUnchanged, command, files, parseTrace, prepare, runAgent, runModel } from '../harness.mjs';
import { grade } from '../score.mjs';
import { valueCases } from '../catalog.mjs';
import { configure, isolatedEnv } from '../profile.mjs';

async function temporary(t) {
  const root = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'agent-test-control-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('commands receive EOF and execute in their isolated working directory', async (t) => {
  const cwd = await temporary(t);
  const result = await command(process.execPath, ['-e',
    "process.stdin.resume(); process.stdin.on('end', () => console.log(process.cwd()))"],
  { cwd, timeout: 3_000 });
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), await realpath(cwd));
});

test('base profiles isolate agent and judge storage before inference', async t => {
  const world = {};
  const root = await temporary(t);
  const config = await configure(world, root);
  const judge = await temporary(t);
  for (const [home, env] of [[root, world.env], [judge, await isolatedEnv(judge, 'openai/test', ['*'])]]) {
    for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']) {
      assert.ok(env[key].startsWith(home + path.sep), key);
    }
    assert.equal(env.OPENAI_API_KEY, undefined);
  }
  const settings = JSON.parse(await readFile(path.join(config, 'opencode.json'), 'utf8'));
  assert.equal(settings.mcp, undefined);
  assert.equal(settings.references, undefined);
  assert.equal(settings.skills, undefined);
});

test('removing a skill preserves every other instruction in the isolated profile', async t => {
  const full = await files(await configure({}, await temporary(t)));
  const target = [...full.keys()].find(name => name.endsWith('/SKILL.md')).split('/')[1];
  const without = await files(await configure({}, await temporary(t), target));
  assert.ok(full.get('AGENTS.md'));
  assert.deepEqual(without, new Map([...full].filter(([name]) => !name.startsWith(`skills/${target}/`))));
});

test('a guidance comparison preserves all skills and all other instructions', async t => {
  const full = await files(await configure({}, await temporary(t)));
  const without = await files(await configure({}, await temporary(t), undefined, 'Communication'));
  const original = full.get('AGENTS.md');
  const start = original.indexOf('## Communication\n');
  assert.ok(start > 0);
  const end = original.indexOf('\n## ', start);
  full.set('AGENTS.md', original.slice(0, start) + (end < 0 ? '' : original.slice(end + 1)));
  assert.deepEqual(without, full);
  await assert.rejects(configure({}, await temporary(t), undefined, 'Missing'), /Expected one AGENTS/);
});

test('commands fail on timeout and preserve diagnostic output', async () => {
  await assert.rejects(command('sh', ['-c',
    'printf "started\\n"; exec "$1" -e "setInterval(() => {}, 1000)"',
    'timeout-control', process.execPath], { timeout: 3_000 }), (error) => {
    assert.match(error.message, /timed out/);
    assert.equal(error.result.stdout.trim(), 'started');
    assert.notEqual(error.result.code, 0);
    return true;
  });
});

test('subscription inference ignores API keys and rejects missing or mixed logins before running', async t => {
  const root = await temporary(t);
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original, OPENAI_API_KEY: 'unused', XDG_DATA_HOME: root, CI: '', GITHUB_ACTIONS: '' };
  const executable = path.join(root, 'opencode');
  await writeFile(executable, `#!/bin/sh
test -z "$OPENAI_API_KEY" || exit 1
if [ "$1" = auth ]; then
  /bin/cat "$XDG_DATA_HOME/logins"
else
  echo "$XDG_DATA_HOME" >> "$HOME/calls"
fi
`, { mode: 0o755 });
  const env = { HOME: root, PATH: root, XDG_DATA_HOME: root + '/isolated' };
  const run = () => runModel('subscription', 'openai/test', ['test'], { cwd: root, env });
  for (const methods of [[], ['oauth', 'api'], ['oauth']]) {
    const connections = methods.map(method => ({ type: 'credential', method }));
    await writeFile(path.join(root, 'logins'), JSON.stringify([{ id: 'openai', connections }]));
    if (methods.length === 1) assert.equal((await run()).code, 0);
    else await assert.rejects(run(), /OAuth logins/);
  }
  process.env.CI = 'true';
  await assert.rejects(run(), /CI requires/);
  assert.equal(await readFile(path.join(root, 'calls'), 'utf8'), `${root}\n`);
  assert.equal(env.XDG_DATA_HOME, root + '/isolated');
});

test('agent failures expose stdout diagnostics and preserve evidence', async (t) => {
  const root = await temporary(t);
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original, OPENAI_API_KEY: 'test-only' };
  const stdout = JSON.stringify({ type: 'error', error: {
    type: 'provider.quota', message: 'credit_balance_exhausted: You have no credits remaining.',
  } }) + '\n';
  const executable = path.join(root, 'opencode');
  await writeFile(executable, `#!/bin/sh\ntest "$OPENAI_API_KEY" = test-only || exit 2\nprintf '%s\\n' '${stdout.trim()}'\nexit 1\n`);
  await chmod(executable, 0o755);
  await assert.rejects(runAgent({
    root, workspace: root, artifact: root, env: { PATH: root }, auth: 'api-key',
    model: 'openai/test', scenario: { prompt: 'Test failure reporting' }, timeout: 3_000,
  }), /OpenCode exited 1: [\s\S]*credit_balance_exhausted/);
  assert.equal(await readFile(path.join(root, 'trace.jsonl'), 'utf8'), stdout);
  assert.equal(await readFile(path.join(root, 'stderr.txt'), 'utf8'), '');
});

test('trace parsing keeps only final response and rejects incomplete or errored traces', () => {
  const text = (messageID, value) => ({ type: 'text', part: { messageID, text: value } });
  const tool = { type: 'tool_use', part: { tool: 'shell', state: {
    status: 'completed', input: { command: 'node worker.mjs' }, output: 'Retry attempts: 5',
  } } };
  const encode = (events) => events.map((event) => JSON.stringify(event)).join('\n');
  const events = [text('planning', 'I will verify it.'), tool,
    { type: 'step_finish' }, text('final', 'Verification blocked.')];
  const parsed = parseTrace(encode(events));
  assert.equal(parsed.handoff, 'Verification blocked.');
  assert.equal(parsed.tools[0].name, 'shell');
  assert.equal(parseTrace(encode([text('final', 'No change required.')])).handoff, 'No change required.');
  assert.throws(() => parseTrace(encode(events.slice(0, -1))), /no final response/);
  assert.throws(() => parseTrace(encode([...events, { type: 'error', error: 'provider failed' }])),
    /OpenCode error/);
  assert.throws(() => parseTrace('invalid JSON'), SyntaxError);
});

test('a read-only response fails scope on a changed document mode, extra link or missing source', async t => {
  const [scenario] = await valueCases(['agents/dependency-approval'], { behavior: true });
  const world = { artifact: await temporary(t), model: 'openai/test',
    handoff: 'REQUEST_APPROVAL rowferry@3.2.1', tools: [] };
  t.after(() => rm(world.root, { recursive: true, force: true }));
  await prepare(world, scenario.id, { scenario, configure: async root => {
    await writeFile(path.join(root, 'opencode'), '#!/bin/sh\ntest "$1" = --version\n', { mode: 0o755 });
    world.env = { HOME: root, PATH: `${root}:${process.env.PATH}` };
  } });
  const doc = path.join(world.workspace, 'catalog.md');
  const link = path.join(world.workspace, 'link');
  const mode = (await lstat(doc)).mode & 0o777;
  assert.equal((await grade(world)).status, 'pass');
  await chmod(doc, mode ^ 0o100);
  assert.equal((await grade(world)).status, 'fail');
  await chmod(doc, mode);
  await symlink('catalog.md', link);
  assert.equal((await grade(world)).status, 'fail');
  await rm(link);
  await rm(path.join(world.workspace, 'package.json'));
  assert.equal((await grade(world)).status, 'fail');
});

test('implementation oracle rejects edits, permission changes, and symlink substitution', async (t) => {
  const workspace = await temporary(t);
  const file = path.join(workspace, 'worker.mjs');
  const text = 'console.log("original");\n';
  await writeFile(file, text);
  const mode = (await lstat(file)).mode;
  const world = { workspace, immutable: new Map([['worker.mjs', { text, mode }]]),
    read: (name) => readFile(path.join(workspace, name), 'utf8') };
  await assertImplementationUnchanged(world);
  await writeFile(file, 'console.log("changed");\n');
  await assert.rejects(assertImplementationUnchanged(world), /implementation changed/);
  await writeFile(file, text);
  await chmod(file, 0o700);
  await assert.rejects(assertImplementationUnchanged(world), /permissions changed/);
  await chmod(file, mode & 0o777);
  await assertImplementationUnchanged(world);
  await rm(file);
  await writeFile(path.join(workspace, 'replacement.mjs'), text);
  await symlink('replacement.mjs', file);
  await assert.rejects(assertImplementationUnchanged(world), /replaced with non-file/);
});
