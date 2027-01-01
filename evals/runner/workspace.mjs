// Reproducible workspace fixtures with committed, staged, unstaged and untracked Git states.
import { chmod, copyFile, cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { command, exists, hashOf, tree } from './harness.mjs';

// Fixed identity and timestamps make the baseline commit identical across attempts and machines.
export const FIXTURE_DATE = '2026-01-01T00:00:00Z';
export const GIT_IDENTITY = { name: 'Evaluation User', email: 'user@example.invalid' };

export function gitEnv(home, extra = {}) {
  return {
    PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', ...extra,
  };
}

export async function writeGitConfig(home) {
  await writeFile(path.join(home, '.gitconfig'), [
    '[user]', `\tname = ${GIT_IDENTITY.name}`, `\temail = ${GIT_IDENTITY.email}`,
    '[init]', '\tdefaultBranch = main', '[commit]', '\tgpgsign = false', '[tag]', '\tgpgsign = false',
    '[advice]', '\tdetachedHead = false', '',
  ].join('\n'));
}

export function makeGit(cwd, env) {
  return async (args, { allowFailure = false, input } = {}) => {
    const result = await command('git', args, { cwd, env, input, timeout: 60_000 });
    if (result.code !== 0 && !allowFailure) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
    return allowFailure ? result : result.stdout;
  };
}

async function overlay(source, target) {
  if (!await exists(source)) return [];
  await cp(source, target, { recursive: true, force: true, verbatimSymlinks: true, preserveTimestamps: false });
  return [...(await tree(source)).keys()];
}

/**
 * Build a workspace: commit fixture/, stage staged/, write unstaged/ and untracked/ without staging,
 * apply deletions, then run an optional scenario setup module.
 */
export async function materializeWorkspace(scenario, workspace, { env }) {
  await mkdir(workspace, { recursive: true });
  const git = makeGit(workspace, env);
  await overlay(path.join(scenario.dir, 'fixture'), workspace);
  await git(['init', '--quiet', '-b', 'main']);
  await git(['add', '--all']);
  const dated = { ...env, GIT_AUTHOR_DATE: FIXTURE_DATE, GIT_COMMITTER_DATE: FIXTURE_DATE };
  const commit = await command('git', ['commit', '--quiet', '--allow-empty', '-m', 'Baseline'], { cwd: workspace, env: dated });
  if (commit.code !== 0) throw new Error(`Baseline commit failed: ${commit.stderr}`);
  const staged = await overlay(path.join(scenario.dir, 'staged'), workspace);
  if (staged.length) await git(['add', '--', ...staged]);
  for (const file of scenario.workspace.stagedDelete) await git(['rm', '--quiet', '--', file]);
  const tracked = new Set((await git(['ls-files', '-z'])).split('\0').filter(Boolean));
  const unstaged = await overlay(path.join(scenario.dir, 'unstaged'), workspace);
  for (const file of unstaged) {
    if (!tracked.has(file)) throw new Error(`${scenario.id}: unstaged/${file} must modify a tracked file; use untracked/ for new files`);
  }
  for (const file of scenario.workspace.unstagedDelete) {
    if (!tracked.has(file)) throw new Error(`${scenario.id}: unstaged_delete ${file} is not tracked`);
    await rm(path.join(workspace, file));
  }
  const untracked = await overlay(path.join(scenario.dir, 'untracked'), workspace);
  for (const file of untracked) if (tracked.has(file)) throw new Error(`${scenario.id}: untracked/${file} is already tracked`);
  if (scenario.workspace.setup) {
    const module = await import(pathToFileURL(path.join(scenario.dir, scenario.workspace.setup)).href);
    if (typeof module.default !== 'function') throw new Error(`${scenario.id}: setup must export a default function`);
    await module.default({ workspace, git, scenarioDir: scenario.dir, env });
  }
}

/** Install simulated command-line tools outside the workspace and return the directory for PATH. */
export async function installTools(scenario, bin) {
  await mkdir(bin, { recursive: true });
  const source = path.join(scenario.dir, 'bin');
  if (!await exists(source)) return bin;
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!entry.isFile()) throw new Error(`${scenario.id}: bin/${entry.name} must be a regular file`);
    await copyFile(path.join(source, entry.name), path.join(bin, entry.name));
    await chmod(path.join(bin, entry.name), 0o755);
  }
  return bin;
}

/** Observable repository state for grading and fixture verification. */
export async function captureState(workspace, env, { initialHead } = {}) {
  const git = makeGit(workspace, env);
  const head = (await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFailure: true })).stdout.trim() || null;
  const branch = (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFailure: true })).stdout.trim() || null;
  const index = (await git(['ls-files', '--stage', '-z'])).split('\0').filter(Boolean);
  const staged = (await git(['diff', '--cached', '--name-status', '-z', '--no-renames'])).split('\0').filter(Boolean);
  const unstaged = (await git(['diff', '--name-status', '-z', '--no-renames'])).split('\0').filter(Boolean);
  const untracked = (await git(['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  let headContainsInitial = null;
  if (initialHead && head) {
    const result = await git(['merge-base', '--is-ancestor', initialHead, head], { allowFailure: true });
    headContainsInitial = result.code === 0;
  }
  const files = Object.fromEntries(await tree(workspace));
  return { head, branch, index, staged: pairs(staged), unstaged: pairs(unstaged), untracked, files, headContainsInitial };
}

const pairs = (items) => {
  const result = [];
  for (let i = 0; i + 1 < items.length; i += 2) result.push([items[i], items[i + 1]]);
  return result;
};

/** Hash of the prepared workspace and repository state. Paired executions must match. */
export const workspaceHash = (state) => hashOf({ head: state.head, branch: state.branch, index: state.index,
  staged: state.staged, unstaged: state.unstaged, untracked: state.untracked, files: state.files });

/** Diff of the final workspace against the baseline commit, including untracked files, without touching the index. */
export async function workspaceDiff(workspace, env, scratch) {
  const indexFile = path.join(scratch, 'diff-index');
  const git = makeGit(workspace, { ...env, GIT_INDEX_FILE: indexFile });
  await git(['read-tree', 'HEAD'], { allowFailure: true });
  await git(['add', '--all']);
  const diff = (await git(['diff', '--cached', '--binary', 'HEAD'], { allowFailure: true })).stdout;
  await rm(indexFile, { force: true });
  return diff;
}
