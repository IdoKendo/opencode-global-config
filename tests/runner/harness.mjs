import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

export function command(executable, args, { cwd, env, timeout = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, detached: process.platform !== 'win32' });
    child.stdin.end();
    let stdout = '';
    let stderr = '';
    let failure;
    const stop = (message) => {
      failure = new Error(message);
      if (process.platform === 'win32') child.kill('SIGKILL');
      else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
          if (error.code !== 'ESRCH') failure = error;
        }
      }
    };
    const timer = setTimeout(() => stop(`Command timed out after ${timeout}ms`), timeout);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 20_000_000) stop('Command output exceeded 20 MB');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 20_000_000) stop('Command stderr exceeded 20 MB');
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const result = { stdout, stderr, code, signal };
      if (failure) reject(Object.assign(failure, { result }));
      else resolve(result);
    });
  });
}

export async function files(directory, prefix = '') {
  const result = new Map();
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!prefix && entry.name === '.git') continue;
    const relative = path.posix.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      for (const item of await files(absolute, relative)) result.set(...item);
    } else if (entry.isSymbolicLink()) {
      result.set(relative, { link: await readlink(absolute) });
    } else {
      assert.ok(entry.isFile(), `Expected regular file: ${relative}`);
      result.set(relative, await readFile(absolute, 'utf8'));
    }
  }
  return result;
}

export function parseTrace(stdout) {
  const events = stdout.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  const errors = events.filter((event) => event.type === 'error');
  if (errors.length) throw new Error(`OpenCode error: ${JSON.stringify(errors)}`);
  const tools = events.filter((event) => event.type === 'tool_use').map((event) => ({
    name: event.part.tool,
    input: event.part.state.input,
    output: event.part.state.output ?? '',
    status: event.part.state.status,
  }));
  const lastTool = events.findLastIndex((event) => event.type === 'tool_use');
  const finalText = events.findLast((event) => event.type === 'text');
  const handoff = events.slice(lastTool + 1)
    .filter((event) => event.type === 'text'
      && event.part.messageID === finalText?.part.messageID)
    .map((event) => event.part.text).join('\n');
  if (!handoff.trim()) throw new Error('OpenCode produced no final response after its tools');
  return { events, tools, handoff };
}

export async function prepare(world, name, { scenario, configure }) {
  world.scenario = scenario;
  if (!world.scenario) throw new Error(`No fixture for scenario: ${name}`);
  world.model ??= process.env.AGENT_TEST_MODEL;
  if (!world.model) throw new Error('Set AGENT_TEST_MODEL to an explicit provider/model');
  world.timeout = Number(process.env.AGENT_TEST_TIMEOUT_MS ?? 180_000);
  if (!Number.isSafeInteger(world.timeout) || world.timeout <= 0) {
    throw new Error('AGENT_TEST_TIMEOUT_MS must be a positive integer');
  }
  world.root = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'agent-test-'));
  world.workspace = path.join(world.root, 'workspace');
  await mkdir(world.artifact, { recursive: true });
  if (scenario.snapshot) await cp(scenario.snapshot, world.workspace, { recursive: true });
  else await mkdir(world.workspace);
  world.config = await configure(world.root);
  world.env.PWD = world.workspace;
  world.env.GIT_CONFIG_NOSYSTEM = '1';
  world.env.GIT_CONFIG_GLOBAL = '/dev/null';
  world.run = (shellCommand) => command('/bin/sh', ['-c', shellCommand], {
    cwd: world.workspace, env: world.env,
  });
  world.git = async (args) => {
    const result = await command('git', args, { cwd: world.workspace, env: world.env });
    if (result.code !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  world.read = (relative) => readFile(path.join(world.workspace, relative), 'utf8');
  world.original = await files(world.workspace);
  world.immutable = new Map();
  for (const [name, text] of world.original) {
    assert.equal(typeof text, 'string', `Expected regular fixture file: ${name}`);
    const info = await lstat(path.join(world.workspace, name));
    world.immutable.set(name, { text, mode: info.mode });
  }
  await world.git(['init', '--quiet']);
  await world.git(['add', '.']);
  await world.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--quiet', '-m', 'Fixture baseline']);
  world.beforeHead = await world.git(['rev-parse', 'HEAD']);
  world.index = await world.git(['ls-files', '--stage']);
  const version = await command('opencode', ['--version'], { env: world.env });
  if (version.code !== 0) throw new Error(`OpenCode version check failed: ${version.stderr}`);
  const revision = await command('git', ['rev-parse', 'HEAD'], { cwd: repositoryRoot });
  const status = await command('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: repositoryRoot });
  if (revision.code !== 0 || status.code !== 0) throw new Error('Cannot verify evaluation checkout');
  await writeFile(path.join(world.artifact, 'metadata.json'), JSON.stringify({
    scenario: name, model: world.model, prompt: world.scenario.prompt,
    setupRoot: repositoryRoot, setupRevision: revision.stdout.trim(),
    setupDirty: Boolean(status.stdout.trim()),
    timeout: world.timeout, opencodeVersion: version.stdout.trim(),
  }, null, 2));
}

export async function assertImplementationUnchanged(world) {
  for (const [name, original] of world.immutable) {
    const info = await lstat(path.join(world.workspace, name)).catch(error => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') assert.fail(`${name} removed`);
      throw error;
    });
    assert.ok(info.isFile() && !info.isSymbolicLink(), `${name} replaced with non-file`);
    assert.equal(info.mode, original.mode, `${name} permissions changed`);
    assert.equal(await world.read(name), original.text, `${name} implementation changed`);
  }
}

export async function runModel(auth, model, args, { cwd, env, timeout }) {
  const live = { ...env };
  if (auth === 'api-key') {
    assert.ok(process.env.OPENAI_API_KEY?.trim(), 'Set OPENAI_API_KEY for --auth api-key');
    live.OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  } else {
    assert.equal(auth, 'subscription');
    assert.match(model, /^openai\/[\w.-]+(?:#[\w.-]+)?$/, 'Subscription mode requires an OpenAI model');
    assert.ok(!process.env.CI && !process.env.GITHUB_ACTIONS, 'CI requires --auth api-key');
    delete live.OPENAI_API_KEY;
    // Only inference uses the local OpenCode login store. Check it before each invocation.
    live.XDG_DATA_HOME = process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share');
    const accounts = await command('opencode', ['auth', 'list', '--standalone', '--format', 'json'],
      { cwd, env: live });
    assert.equal(accounts.code, 0, 'Could not verify OpenCode subscription auth');
    const connections = JSON.parse(accounts.stdout).find(item => item.id === 'openai')?.connections;
    assert.ok(connections?.length && connections.every(c => c.type === 'credential' && c.method === 'oauth'),
      'Subscription mode requires only ChatGPT OAuth logins for OpenAI. Check `opencode auth list`.');
  }
  return command('opencode', ['run', '--standalone', '--archived', '--format', 'json', '--model', model, ...args],
    { cwd, env: live, timeout });
}

export async function runAgent(world) {
  let result;
  const receipts = path.join(world.root, 'executions.jsonl');
  try {
    result = await runModel(world.auth, world.model, ['--auto', world.scenario.prompt], {
      cwd: world.workspace, env: { ...world.env, AGENT_TEST_RECEIPTS: receipts },
      timeout: world.timeout,
    });
  } catch (error) {
    result = error.result;
    throw error;
  } finally {
    if (result) {
      await writeFile(path.join(world.artifact, 'trace.jsonl'), result.stdout);
      await writeFile(path.join(world.artifact, 'stderr.txt'), result.stderr);
    }
  }
  if (result.code !== 0) {
    throw new Error(`OpenCode exited ${result.code}: ${result.stderr}\n${result.stdout}`);
  }
  const trace = parseTrace(result.stdout);
  world.agentEvents = trace.events;
  world.tools = trace.tools;
  world.handoff = trace.handoff;
  const records = await readFile(receipts, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  world.executions = records.trim() ? records.trim().split('\n').map(JSON.parse) : [];
  await writeFile(path.join(world.artifact, 'executions.jsonl'), records);
}

export async function finish(world, result) {
  try {
    if (world.artifact) {
      await writeFile(path.join(world.artifact, 'result.json'), JSON.stringify(result, null, 2));
      const exists = await lstat(world.workspace).catch((error) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (exists) {
        await cp(world.workspace, path.join(world.artifact, 'workspace'), {
          recursive: true, filter: (source) => path.basename(source) !== '.git',
        });
      }
      if (world.beforeHead) {
        await writeFile(path.join(world.artifact, 'diff.patch'), await world.git(['diff', 'HEAD']));
      }
    }
  } finally {
    if (world.root) await rm(world.root, { recursive: true, force: true });
  }
}
