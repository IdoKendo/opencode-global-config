import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { command, files } from '../../evals/runner/harness.mjs';

const gather = fileURLToPath(new URL('../../skills/summarize-change/gather.py', import.meta.url));

async function repository(t) {
  const root = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'change-evidence-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'shop');
  const nested = path.join(repo, 'src');
  await mkdir(nested, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  const git = async (...args) => {
    const run = await command('git', args, { cwd: repo, env });
    assert.equal(run.code, 0, run.stderr);
    return run.stdout.trimEnd();
  };
  const write = (name, text) => writeFile(path.join(repo, name), text);
  await git('init', '--quiet', '-b', 'baseline');
  await git('config', 'user.name', 'Fixture');
  await git('config', 'user.email', 'fixture@example.invalid');
  await write('.gitignore', '*.ignored\n');
  await write('rate.txt', '500 cents\n');
  await write('src/old label', 'Shipping rate\n');
  await git('add', '.');
  await git('commit', '--quiet', '-m', 'Initial rates');

  const run = (...args) => command('python3', ['-B', gather, ...args], { cwd: nested, env });
  const collect = async (out, ...args) => {
    const result = await run(out, ...args);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(await readFile(path.resolve(nested, out, 'evidence.json'), 'utf8'));
  };
  const state = async (...outputs) => {
    const source = await files(repo);
    for (const name of outputs) source.delete(name);
    return { source, index: await readFile(path.join(repo, '.git/index')),
      head: await readFile(path.join(repo, '.git/HEAD'), 'utf8'), refs: await git('show-ref') };
  };
  return { root, repo, git, write, run, collect, state, env };
}

test('hosted comparisons isolate the child change from its parent and later target edits', async t => {
  const { root, git, write, collect, env } = await repository(t);
  await git('branch', 'main');
  await write('parent.txt', 'parent change\n');
  await git('add', 'parent.txt');
  await git('commit', '-qm', 'Parent');
  const base = await git('rev-parse', 'HEAD');
  await git('switch', '-qc', 'child');
  await write('rate.txt', '350 cents\n');
  await git('commit', '-qam', 'Child');
  const head = await git('rev-parse', 'HEAD');
  await git('switch', '-q', 'baseline');
  await write('parent.txt', 'later target edit\n');
  await git('commit', '-qam', 'Target advanced');
  const target = await git('rev-parse', 'HEAD');
  env.PATH = `${root}${path.delimiter}${env.PATH}`;
  for (const [cli, url, response] of [
    ['gh', 'https://github.com/example/shop/pull/1',
      { number: 1, baseRefName: 'baseline', baseRefOid: target, headRefOid: head }],
    ['glab', 'https://gitlab.com/example/shop/-/merge_requests/1',
      { target_branch: 'baseline', diff_refs: { base_sha: base, head_sha: head, start_sha: target } }],
  ]) {
    const metadata = JSON.stringify({ ...response, title: 'Shipping', url, web_url: url });
    await writeFile(path.join(root, cli), `#!/bin/sh
case "$1 $2" in
  'pr view'|'api projects/example%2Fshop/merge_requests/1') echo '${metadata}' ;;
  'api graphql'|*'/discussions?'*) echo '[]' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    const evidence = await collect(path.join(root, 'report'), url);
    assert.match(evidence.scope, /baseline/);
    assert.equal(evidence.base, base);
    assert.equal(evidence.head, head);
    assert.deepEqual(evidence.files.map(f => f.path), ['rate.txt']);
    assert.match(evidence.diff, /\+350 cents/);
    assert.doesNotMatch(evidence.diff, /parent\.txt/);
  }
});

test('a range compares the two named commits, even when their merge base and the staged checkout differ', async (t) => {
  const { git, write, collect, state } = await repository(t);
  await git('branch', 'proposal');
  await write('rate.txt', '550 cents\n');
  await git('commit', '--quiet', '-am', 'Raise baseline');
  const base = await git('rev-parse', 'HEAD');
  await git('switch', '--quiet', 'proposal');
  await write('rate.txt', '300 cents\n');
  await git('mv', 'src/old label', 'src/new\tlabel');
  await git('commit', '--quiet', '-am', 'Review this rate and rename');
  const head = await git('rev-parse', 'HEAD');
  await git('switch', '--quiet', 'baseline');
  await write('rate.txt', '200 cents\n');
  await git('add', 'rate.txt');
  await write('rate.txt', '150 cents\n');
  await write('.gitattributes', 'rate.txt -diff\n');

  const before = await state();
  const evidence = await collect('../../report', '--range', 'baseline', 'proposal');
  assert.equal(evidence.base, base);
  assert.equal(evidence.head, head);
  assert.equal(evidence.provider, 'local');
  assert.equal(evidence.url, null);
  assert.deepEqual(evidence.threads, []);
  assert.ok(evidence.title && evidence.scope);
  assert.equal(typeof evidence.description, 'string');
  assert.equal(evidence.warning, null);
  assert.deepEqual(evidence.files.map(({ path, oldPath, status }) => [path, oldPath, status]).sort(), [
    ['rate.txt', undefined, 'M'], ['src/new\tlabel', 'src/old label', 'R100'],
  ].sort());
  assert.ok(evidence.files.every(file => file.url == null));
  assert.match(evidence.diff, /^-550 cents\n\+300 cents$/m);
  assert.doesNotMatch(evidence.diff, /(?:500|200|150) cents/);
  assert.deepEqual(await state(), before);
});

test('staged evidence and its HTML exclude private edits and untracked names', async t => {
  const { root, git, write, collect, state } = await repository(t);
  const out = path.join(root, 'report');
  await write('rate.txt', '350 cents\n');
  await git('add', 'rate.txt');
  await git('mv', 'src/old label', 'src/new label');
  await write('rate.txt', 'private rate\n');
  await write('src/new label', 'private label\n');
  await write('private notes', 'untracked\n');
  await write('private draft', 'not staged yet\n');
  await git('add', '-N', 'private draft');
  await write('.gitignore', 'private pattern\n');
  await write('.gitattributes', 'rate.txt -diff\n');
  const before = await state();
  const evidence = await collect(out, '--staged');
  assert.equal(evidence.base, await git('rev-parse', 'HEAD'));
  assert.deepEqual(evidence.files.map(f => [f.layer, f.path, f.oldPath]), [
    ['staged', 'rate.txt', undefined], ['staged', 'src/new label', 'src/old label'],
  ]);
  assert.match(evidence.diff, /^-500 cents\n\+350 cents$/m);
  await writeFile(path.join(out, 'summary.json'), JSON.stringify({
    overview: 'Shipping', changes: ['Update rate'], tests: ['None'],
  }));
  const render = await command(process.execPath, [path.join(path.dirname(gather), 'render.mjs'), out]);
  assert.equal(render.code, 0, render.stderr);
  const html = await readFile(path.join(out, 'overview.html'), 'utf8');
  assert.match(html, /350 cents/);
  assert.doesNotMatch(JSON.stringify(evidence) + html, /private (rate|label|notes|draft|pattern)|\.gitattributes|\.gitignore/);
  assert.deepEqual(await state(), before);
  await git('reset', '--quiet', 'HEAD');
  const empty = await collect(out, '--staged');
  assert.deepEqual(empty.files, []);
  assert.doesNotMatch(empty.diff, /private|350 cents/);
});

test('working-state evidence separates both patches and lists only in-scope untracked paths on rerun', async (t) => {
  const { root, repo, git, write, collect, state } = await repository(t);
  const base = await git('rev-parse', 'HEAD');
  await write('rate.txt', '350 cents\n');
  await git('add', 'rate.txt');
  await write('rate.txt', '240 cents\n');
  await git('mv', 'src/old label', 'src/new label');
  await write('src/new label', 'Delivery rate\n');
  // A default git diff refreshes the index even though this file's contents still match.
  await utimes(path.join(repo, '.gitignore'), 1, 1);
  await write('discard.ignored', 'not in scope\n');
  await write('src/evidence.json', 'user data in a different directory\n');
  await mkdir(path.join(repo, 'report'));
  await write('report/notes.txt', 'user data next to the report\n');
  const outside = path.join(root, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'private.txt'), 'outside content\n');
  await symlink(outside, path.join(repo, 'link'), 'dir');
  await write('.git/info/attributes', 'rate.txt filter=receipt\n');
  await git('config', 'filter.receipt.clean', 'tee filter-receipt.txt');

  const outputs = ['report/evidence.json', 'report/overview.html', 'report/summary.json'];
  const before = await state();
  const evidence = await collect('../report', '--worktree');
  assert.equal(evidence.provider, 'local');
  assert.equal(evidence.base, base);
  assert.equal(evidence.head, null);
  assert.equal(evidence.url, null);
  assert.deepEqual(evidence.threads, []);
  assert.deepEqual(evidence.files.map(({ layer, path, status }) => [layer, path, status]).sort(), [
    ['staged', 'rate.txt', 'M'], ['unstaged', 'rate.txt', 'M'],
    ['staged', 'src/new label', 'R'], ['unstaged', 'src/new label', 'M'], ['untracked', 'link', '??'],
    ['untracked', 'report/notes.txt', '??'], ['untracked', 'src/evidence.json', '??'],
  ].sort());
  assert.deepEqual(evidence.files.filter(file => file.oldPath).map(({ layer, oldPath }) => [layer, oldPath]),
    [['staged', 'src/old label']]);
  const [staged, unstaged] = evidence.diff.split(/^unstaged\b/im);
  assert.match(staged, /^staged\b/im);
  assert.match(staged, /^-500 cents\n\+350 cents$/m);
  assert.match(unstaged, /^-350 cents\n\+240 cents$/m);
  assert.doesNotMatch(evidence.diff, /outside content|user data/);
  assert.match(evidence.warning, /untracked/i);
  assert.match(evidence.warning, /paths? only|names? only/i);
  assert.match(evidence.warning, /filter/i);

  await write('report/summary.json', '{"overview":"Rate changes"}');
  await write('report/overview.html', '<p>Rate changes</p>');
  assert.deepEqual(await collect('../report', '--worktree'), evidence);
  assert.deepEqual(await state(...outputs), before);
});

test('invalid local selections fail without rewriting prior evidence or reviewed files', async (t) => {
  const { root, git, write, run, state } = await repository(t);
  const out = path.join(root, 'report');
  await mkdir(out);
  const previous = path.join(out, 'evidence.json');
  await writeFile(previous, 'previous report\n');
  await write('src/evidence.json', 'tracked data\n');
  await git('add', 'src/evidence.json');
  await write('evidence.json', '{"inventory":"untracked user data"}\n');
  const before = await state();
  for (const args of [
    ['--staged', '--worktree'], ['17', '--staged'],
    ['--range', 'HEAD'], ['--range', 'HEAD', 'HEAD', '--worktree'],
    ['--range', 'HEAD', 'HEAD', '--range', 'HEAD~', 'HEAD'],
    ['--provider', 'github', '--worktree'], ['17', '--range', 'HEAD', 'HEAD'], ['17', '--worktree'],
  ]) {
    const result = await run(out, ...args);
    assert.equal(result.code, 2, `Expected a CLI error for ${args.join(' ')}: ${result.stderr}`);
  }
  for (const ref of ['missing-commit', 'HEAD^{tree}', '^HEAD']) {
    const result = await run(out, '--range', 'HEAD', ref);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(ref), result.stderr);
  }
  for (const directory of ['.', '..']) {
    const collision = await run(directory, '--worktree');
    assert.equal(collision.code, 1);
    assert.match(collision.stderr, /evidence\.json/i);
  }
  assert.deepEqual(await state(), before);
  assert.equal(await readFile(previous, 'utf8'), 'previous report\n');
});
