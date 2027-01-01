// Process, filesystem and hashing primitives shared by the evaluation runner and integration tests.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
export const evalsRoot = path.join(repositoryRoot, 'evals');

// Captured output per stream. A larger stream stops the command, so one run cannot exhaust memory.
export const OUTPUT_LIMIT_BYTES = 32 * 1024 * 1024;

/**
 * Run an executable without a shell. Resolves with { stdout, stderr, code, signal, timedOut, ms }.
 * A timeout or an output overflow kills the whole process group and still resolves,
 * so callers keep partial output as diagnostic evidence.
 */
export function command(executable, args = [], { cwd, env, timeout = 30_000, input } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(executable, args, { cwd, env, detached: process.platform !== 'win32' });
    const out = [];
    const err = [];
    let sizes = [0, 0];
    let stopped;
    const stop = (reason) => {
      if (stopped) return;
      stopped = reason;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    };
    const timer = setTimeout(() => stop('timeout'), timeout);
    const collect = (chunks, index) => (chunk) => {
      sizes[index] += chunk.length;
      if (sizes[index] > OUTPUT_LIMIT_BYTES) return stop('output-limit');
      chunks.push(chunk);
    };
    child.stdout.on('data', collect(out, 0));
    child.stderr.on('data', collect(err, 1));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'),
        code, signal, timedOut: stopped === 'timeout', overflow: stopped === 'output-limit', ms: Date.now() - started,
      });
    });
  });
}

/**
 * Read a directory tree into a Map of POSIX relative path → text or { link }.
 * Skips the top-level .git directory. Rejects special files.
 */
export async function files(directory, prefix = '') {
  const result = new Map();
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (!prefix && entry.name === '.git') continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) result.set(relative, { link: await readlink(absolute) });
    else if (entry.isDirectory()) for (const item of await files(absolute, relative)) result.set(...item);
    else if (entry.isFile()) result.set(relative, await readFile(absolute, 'utf8'));
    else throw new Error(`Unsupported file type: ${relative}`);
  }
  return result;
}

/** Like files(), but records SHA-256 digests and permission bits instead of contents. */
export async function tree(directory, { prefix = '', skip = new Set(['.git']) } = {}) {
  const result = new Map();
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' && !prefix) return result;
    throw error;
  }
  for (const entry of entries) {
    if (!prefix && skip.has(entry.name)) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) result.set(relative, { type: 'link', target: await readlink(absolute) });
    else if (info.isDirectory()) {
      for (const item of await tree(absolute, { prefix: relative, skip })) result.set(...item);
    } else if (info.isFile()) {
      result.set(relative, { type: 'file', mode: (info.mode & 0o777).toString(8), sha256: sha256(await readFile(absolute)) });
    } else throw new Error(`Unsupported file type: ${relative}`);
  }
  return new Map([...result].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** Stable JSON: object keys sorted recursively, array order preserved. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(key => value[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const hashOf = (value) => sha256(canonical(value));

/** Fingerprint a directory by relative path, type, mode and content digest. Missing directories hash as empty. */
export async function fingerprint(directory, options) {
  return hashOf([...await tree(directory, options)]);
}

export async function exists(target) {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Minimal glob for scenario path patterns: `*` within a segment, `**` across segments, `?` one char. */
export function globToRegExp(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '*' && pattern[i + 1] === '*') {
      const slash = pattern[i + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[\\^$.|+()[\]{}]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

export function matchesAny(name, patterns = []) {
  return patterns.some(pattern => globToRegExp(pattern).test(name));
}

/** Run async work with at most `limit` concurrent tasks. `shouldStop()` drains queued work. */
export async function pool(items, limit, work, { shouldStop = () => false } = {}) {
  const queue = [...items];
  const results = [];
  async function worker() {
    while (queue.length && !shouldStop()) {
      const item = queue.shift();
      results.push(await work(item));
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, queue.length)) }, worker));
  return { results, skipped: queue };
}

export function median(values) {
  const known = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!known.length || known.length !== values.length) return null;
  const middle = Math.floor(known.length / 2);
  return known.length % 2 ? known[middle] : (known[middle - 1] + known[middle]) / 2;
}

export function normalizePrompt(text) {
  return text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export const isInside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};
