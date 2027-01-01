// OpenCode runtime adapter: authentication guards, agent invocation, trace parsing and skill catalogs.
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { command } from './harness.mjs';

export const RUNTIME_NAME = 'opencode';
let resolved;

/**
 * Absolute path of the runtime on the host PATH. Scenario tools come first on the agent PATH and may
 * simulate a command with the same name, so the runner never resolves the runtime through that PATH.
 */
export async function runtimePath() {
  if (resolved) return resolved;
  const found = process.env.AGENT_EVAL_OPENCODE
    || (await command('/bin/sh', ['-c', `command -v ${RUNTIME_NAME}`], { env: { PATH: process.env.PATH } })).stdout.trim();
  if (!found) throw new Error('OpenCode is not installed or not on PATH');
  resolved = found;
  return resolved;
}
export const SUBSCRIPTION_PROVIDERS = ['openai', 'claude-agent'];
export const BUILTIN_SKILLS = new Set(['opencode', 'report', 'browser']);
const MODEL = /^([a-z0-9][a-z0-9-]*)\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(?:#([A-Za-z0-9._-]+))?$/;
const CREDENTIAL_VARIABLES = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_OAUTH_TOKEN', 'OPENCODE_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'];

export class AuthError extends Error { userFacing = true; name = 'AuthError'; }

export function parseModel(model) {
  const match = typeof model === 'string' && model.match(MODEL);
  if (!match) throw new AuthError(`Invalid model "${model}". Use provider/model or provider/model#variant.`);
  return { provider: match[1], id: match[2], variant: match[3] };
}

export async function runtimeVersion(env = { PATH: process.env.PATH }) {
  const result = await command(await runtimePath(), ['--version'], { env, timeout: 30_000 });
  if (result.code !== 0) throw new Error(`Cannot determine the OpenCode version: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

const shellQuote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

const ANTHROPIC_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'];

/**
 * Claude Code finds its plan login through the host HOME and USER. Only Claude Code receives them.
 * Token, API-key and third-party provider variables are removed, so Claude Code can use only the
 * interactive plan login and cannot fall back to API billing.
 */
export async function claudeWrapper(dir) {
  const found = process.env.OPENCODE_CLAUDE_PATH
    || (await command('/bin/sh', ['-c', 'command -v claude'], { env: { PATH: process.env.PATH } })).stdout.trim();
  if (!found) throw new AuthError('Claude Code is not installed. Install it or set OPENCODE_CLAUDE_PATH.');
  const env = ['env', ...ANTHROPIC_VARIABLES.flatMap(name => ['-u', name]),
    `HOME=${shellQuote(homedir())}`, `USER=${shellQuote(userInfo().username)}`];
  const wrapper = path.join(dir, 'claude-host');
  await writeFile(wrapper, `#!/bin/sh\nexec ${env.join(' ')} ${shellQuote(found)} "$@"\n`, { mode: 0o700 });
  return wrapper;
}

/**
 * Verify the authentication mechanism immediately before an inference call.
 * Returns the only credential-related variables the runtime receives.
 *
 * - api-key: OpenAI only, and the only mode CI uses. The isolated data directory holds no saved logins,
 *   so nothing can fall back to a plan.
 * - subscription: local only. OpenAI ChatGPT OAuth or Claude Code plan logins only, from the host credential
 *   database. No API key reaches the runtime, so nothing can fall back to API billing.
 */
export async function verifyAuth({ auth, model, scratch, host = process.env }) {
  const { provider } = parseModel(model);
  if (auth === 'api-key') {
    if (provider !== 'openai') throw new AuthError('API-key mode supports only openai/* models');
    const key = host.OPENAI_API_KEY?.trim();
    if (!key) throw new AuthError('Set OPENAI_API_KEY for --auth api-key');
    return { mechanism: 'api-key', env: { OPENAI_API_KEY: key } };
  }
  if (auth !== 'subscription') throw new AuthError('Use --auth subscription or --auth api-key');
  if (host.CI || host.GITHUB_ACTIONS) throw new AuthError('CI requires --auth api-key');
  if (!SUBSCRIPTION_PROVIDERS.includes(provider)) throw new AuthError(`Subscription mode supports ${SUBSCRIPTION_PROVIDERS.join(' and ')} models`);
  const base = { PATH: host.PATH, HOME: homedir(), XDG_DATA_HOME: host.XDG_DATA_HOME || path.join(homedir(), '.local/share') };
  const db = await command(await runtimePath(), ['debug', 'paths', 'db'], { env: base, timeout: 30_000 });
  const database = db.stdout.trim();
  if (db.code !== 0 || !database) throw new AuthError('Cannot locate the OpenCode credential database');
  const listed = await command(await runtimePath(), ['auth', 'list', '--standalone', '--format', 'json'],
    { env: { ...base, OPENCODE_DB: database }, timeout: 60_000 });
  let integrations;
  try {
    integrations = JSON.parse(listed.stdout);
  } catch {
    throw new AuthError('Cannot read OpenCode logins. Check `opencode auth list`.');
  }
  const connections = integrations.find(item => item.id === provider)?.connections ?? [];
  const env = { OPENCODE_DB: database };
  if (provider === 'openai') {
    if (!connections.length) throw new AuthError('No ChatGPT login for OpenAI. Connect it in OpenCode.');
    if (!connections.every(c => c.type === 'credential' && c.method === 'oauth')) {
      throw new AuthError('Ambiguous OpenAI credentials: subscription mode requires only ChatGPT OAuth logins.');
    }
  } else {
    if (!connections.length) throw new AuthError('Connect Claude Agent in OpenCode first.');
    if (!connections.every(c => c.type === 'credential' && c.method === 'external')) {
      throw new AuthError('Ambiguous Claude Agent credentials: subscription mode requires only Claude Code logins.');
    }
    env.OPENCODE_CLAUDE_PATH = await claudeWrapper(scratch);
    const status = await command(env.OPENCODE_CLAUDE_PATH, ['auth', 'status', '--json'], { env: { PATH: host.PATH }, timeout: 60_000 });
    let login = {};
    try { login = JSON.parse(status.stdout); } catch { /* reported below */ }
    if (!(login.loggedIn && login.authMethod === 'claude.ai' && login.apiProvider === 'firstParty')) {
      throw new AuthError('Subscription mode requires a Claude plan login (`claude auth status`).');
    }
  }
  return { mechanism: 'subscription', env };
}

/** Environment for the runtime: isolated profile directories plus explicitly granted variables only. */
export function runtimeEnv(dirs, extra = {}) {
  const env = {
    PATH: extra.PATH ?? process.env.PATH, HOME: dirs.home, USER: 'evaluator', TMPDIR: dirs.tmp, SHELL: '/bin/bash',
    LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TERM: 'dumb', NO_COLOR: '1',
    XDG_CONFIG_HOME: dirs.configHome, XDG_DATA_HOME: dirs.data, XDG_CACHE_HOME: dirs.cache, XDG_STATE_HOME: dirs.state,
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...extra,
  };
  for (const name of CREDENTIAL_VARIABLES) if (!(name in extra)) delete env[name];
  return env;
}

/** Run one non-interactive session. Always resolves; timeouts and failures keep partial output. */
export async function runAgent({ model, prompt, cwd, env, timeout }) {
  return command(await runtimePath(), ['run', '--standalone', '--archived', '--format', 'json', '--auto', '--model', model, prompt],
    { cwd, env, timeout });
}

/** Parse a JSON event trace. Tolerates a truncated final line from a killed process. */
export function parseTrace(stdout) {
  const events = [];
  let malformed = 0;
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      malformed++;
    }
  }
  const session = events.find(event => event.sessionID)?.sessionID ?? null;
  const parent = (event) => event.sessionID === session;
  const tools = events.filter(event => event.type === 'tool_use').map(event => {
    const state = event.part?.state ?? {};
    const exit = state.metadata?.metadata?.exit ?? state.metadata?.exit;
    return { name: event.part?.tool, input: state.input ?? {}, output: typeof state.output === 'string' ? state.output : '',
      status: state.status, exit: Number.isInteger(exit) ? exit : null, parent: parent(event), call: event.part?.id };
  });
  const steps = events.filter(event => event.type === 'step_finish');
  const usage = (items) => {
    const known = items.every(item => item.part?.tokens);
    const sum = (pick) => items.reduce((total, item) => total + (pick(item.part.tokens) ?? 0), 0);
    if (!items.length || !known) return { known: false, steps: items.length };
    return { known: true, steps: items.length, input: sum(t => t.input), output: sum(t => t.output),
      reasoning: sum(t => t.reasoning), cacheRead: sum(t => t.cache?.read), cacheWrite: sum(t => t.cache?.write) };
  };
  const lastTool = events.findLastIndex(event => event.type === 'tool_use' && parent(event));
  const texts = events.slice(lastTool + 1).filter(event => event.type === 'text' && parent(event));
  const finalMessage = texts.at(-1)?.part?.messageID;
  const answer = texts.filter(event => event.part?.messageID === finalMessage).map(event => event.part.text ?? '').join('\n').trim();
  const loaded = tools.filter(tool => tool.name === 'skill' && tool.status === 'completed')
    .map(tool => tool.input.id ?? tool.input.name).filter(Boolean);
  return {
    events, malformed, session, tools, answer, loaded: [...new Set(loaded)],
    errors: events.filter(event => event.type === 'error').map(event => JSON.stringify(event.error ?? event).slice(0, 500)),
    usage: usage(steps.filter(parent)), delegatedUsage: usage(steps.filter(event => !parent(event))),
    finished: steps.filter(parent).at(-1)?.part?.reason === 'stop',
  };
}

/**
 * Ask a short-lived loopback server for the skill catalog at the workspace, without inference.
 * The catalog loads asynchronously, so poll until it contains the expected skills and stabilizes.
 */
export async function skillCatalog({ cwd, env, expected, timeout = 30_000 }) {
  const server = spawn(await runtimePath(), ['serve', '--hostname', '127.0.0.1', '--port', '0'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const signal = AbortSignal.timeout(timeout);
  try {
    const { url, password } = await new Promise((resolve, reject) => {
      let startup = '';
      const read = (chunk) => {
        startup += chunk;
        const url = startup.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        const password = startup.match(/server password (\S+)/)?.[1];
        if (url && password) resolve({ url, password });
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.once('error', reject);
      server.once('exit', code => reject(new Error(`Catalog server exited with ${code}`)));
      signal.addEventListener('abort', () => reject(new Error('Catalog server did not start')), { once: true });
    });
    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
    const list = async () => {
      const target = new URL('/api/skill', url);
      target.searchParams.set('location[directory]', cwd);
      const response = await fetch(target, { signal, headers: { authorization } });
      if (!response.ok) throw new Error(`Skill catalog returned HTTP ${response.status}`);
      return (await response.json()).data.map(({ id, name, description, autoinvoke }) => ({ id, name, description, autoinvoke }));
    };
    let previous;
    for (let attempt = 0; attempt < 12; attempt++) {
      const skills = await list();
      const ids = skills.map(skill => skill.id);
      const complete = expected.every(id => ids.includes(id));
      if (complete && previous && JSON.stringify(previous) === JSON.stringify(skills)) return skills;
      previous = complete ? skills : undefined;
      await delay(Math.min(100 * 2 ** attempt, 1_000));
    }
    throw new Error('Skill catalog did not stabilize with the expected skills');
  } finally {
    try { process.kill(-server.pid, 'SIGKILL'); } catch { /* already stopped */ }
  }
}

/** Compare a discovered catalog with the profile. Built-in runtime skills are allowed in every profile. */
export function catalogProblems(skills, expected) {
  const local = skills.map(skill => skill.id).filter(id => !BUILTIN_SKILLS.has(id)).sort();
  const want = [...expected].sort();
  const missing = want.filter(id => !local.includes(id));
  const extra = local.filter(id => !want.includes(id));
  return [...missing.map(id => `missing skill ${id}`), ...extra.map(id => `unexpected skill ${id}`)];
}
