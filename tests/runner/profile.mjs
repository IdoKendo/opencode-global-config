import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { command, files, repositoryRoot } from './harness.mjs';

export async function fingerprint(directory) {
  const hash = createHash('sha256');
  for (const entry of [...await files(directory)].sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(JSON.stringify(entry));
  }
  return hash.digest('hex');
}

export async function configure(world, root, removed, omitSection) {
  const config = path.join(root, 'config/opencode');
  // Keep local-only commands and private skill resources out of the public benchmark.
  const tracked = await command('git', ['ls-files', '-z', '--', 'skills', 'agents', 'commands'],
    { cwd: repositoryRoot });
  assert.equal(tracked.code, 0, tracked.stderr);
  const paths = tracked.stdout.split('\0').filter(Boolean);
  const skills = paths.filter(file => /^skills\/[^/]+\/SKILL\.md$/.test(file)).map(file => file.split('/')[1]);
  if (removed) assert.ok(skills.includes(removed), `Unknown skill: ${removed}`);
  world.catalog = skills.filter(id => id !== removed).sort();
  await mkdir(path.join(config, 'node_modules'), { recursive: true });
  for (const file of paths) {
    if (removed && file.startsWith(`skills/${removed}/`)) continue;
    await cp(path.join(repositoryRoot, file), path.join(config, file));
  }
  await symlink(path.join(repositoryRoot, 'node_modules/handlebars'), path.join(config, 'node_modules/handlebars'));
  let instructions = await readFile(path.join(repositoryRoot, 'AGENTS.md'), 'utf8');
  if (omitSection) {
    const sections = instructions.split(/(?=^##? )/m);
    const kept = sections.filter(text => text.split(/\r?\n/, 1)[0] !== `## ${omitSection}`);
    assert.equal(sections.length - kept.length, 1, `Expected one AGENTS.md section: ${omitSection}`);
    instructions = kept.join('');
  }
  await writeFile(path.join(config, 'AGENTS.md'), instructions);
  const sourceConfig = JSON.parse(await readFile(path.join(repositoryRoot, 'opencode.json'), 'utf8'));
  const deny = ['webfetch', 'websearch', 'external_directory'];
  const portable = sourceConfig.permissions.filter(rule => !deny.includes(rule.action)
    && !rule.resource?.includes('{env:') && !rule.resource?.startsWith('~/'));
  world.env = await isolatedEnv(root, world.model, deny, portable);
  return config;
}

export async function isolatedEnv(root, model, deny, permissions = []) {
  const config = path.join(root, 'config/opencode');
  await mkdir(config, { recursive: true });
  await writeFile(path.join(config, 'opencode.json'), JSON.stringify({
    // The 2.5.0 API-key catalog predates Astra 6.3. Keep the provider model ID unchanged.
    providers: model === 'openai/gpt-6.3-astra'
      ? { openai: { models: { 'gpt-6.3-astra': { capabilities: { tools: true } } } } }
      : undefined,
    permissions: [...permissions, ...deny.map(action => ({ action, resource: '*', effect: 'deny' }))],
  }));
  return {
    HOME: root, PATH: process.env.PATH, TMPDIR: root, XDG_CONFIG_HOME: path.dirname(config),
    XDG_DATA_HOME: path.join(root, 'data'), XDG_CACHE_HOME: path.join(root, 'cache'),
    XDG_STATE_HOME: path.join(root, 'state'),
  };
}

export async function prepareShell(world) {
  // Login shells can replace PATH after OpenCode starts. Keep fixture tools ahead of host tools.
  const bin = world.referenceBin ?? path.join(world.workspace, 'bin');
  const prefix = [bin, path.dirname(process.execPath)].join(path.delimiter);
  const init = `export PATH='${prefix.replaceAll("'", "'\\''")}':"$PATH"\n`;
  for (const name of ['.zshenv', '.zlogin', '.bash_profile', '.profile']) {
    await writeFile(path.join(world.root, name), init);
  }
  world.env.PATH = `${prefix}${path.delimiter}${world.env.PATH}`;
  const shell = '/bin/bash';
  world.env.SHELL = shell;
  const result = await command(shell, ['-lc', 'command -v node'],
    { cwd: world.workspace, env: world.env });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await realpath(result.stdout.trim()), await realpath(process.execPath), 'Login shell lost Node.js');
  if (world.referenceBin) {
    const tool = await command(shell, ['-lc', 'command -v ctx7'], { cwd: world.workspace, env: world.env });
    assert.equal(await realpath(tool.stdout.trim()), await realpath(path.join(bin, 'ctx7')));
  }
}

// A cold /api/skill can return an empty catalog before the location has loaded.
// Resolve the agent at the same location first, on a short-lived loopback server.
export async function catalog(world) {
  const server = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: world.workspace, env: world.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const signal = AbortSignal.timeout(30_000);
  try {
    const { url, password } = await new Promise((resolve, reject) => {
      let startup = '';
      function read(chunk) {
        startup += chunk;
        const url = startup.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        const password = startup.match(/server password (\S+)\s/)?.[1];
        if (url && password) resolve({ url, password });
      }
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.once('error', reject);
      server.once('exit', code => reject(new Error(`Catalog server exited: ${code}`)));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    async function list(endpoint) {
      const target = new URL(`/api/${endpoint}`, url);
      target.searchParams.set('location[directory]', world.workspace);
      const response = await fetch(target, {
        signal, headers: { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` },
      });
      assert.ok(response.ok, `${endpoint} returned ${response.status}`);
      return (await response.json()).data;
    }
    await list('agent');
    let skills = await list('skill');
    for (let i = 0; skills.length < world.catalog.length && i < 5; i++) {
      await delay(100 * 2 ** i);
      skills = await list('skill');
    }
    const builtin = new Set(['opencode', 'report', 'browser']);
    const local = skills.filter(skill => !builtin.has(skill.id));
    assert.deepEqual(local.map(skill => skill.id).sort(), world.catalog, 'Unexpected skill catalog');
    for (const skill of local) {
      const expected = path.join(world.config, 'skills', skill.id, 'SKILL.md');
      assert.equal(await realpath(skill.path), await realpath(expected));
    }
    return skills.map(({ id, description, autoinvoke }) => ({ id, description, autoinvoke }));
  } finally {
    server.kill();
  }
}
