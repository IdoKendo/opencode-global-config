import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, cp, glob, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyVerdicts, blindSheet } from '../blind.mjs';
import { replayCases, contrastSkill } from '../replay.mjs';
import { negativeCases, valueCases } from '../catalog.mjs';
import { files } from '../harness.mjs';
import { attemptNumbers, behaviorSummary, compare, grade, scoreSuites, tieExtensions, valuePasses } from '../score.mjs';
import { ciSelectors, extraRuns, planRuns } from '../plan.mjs';

test('each auto-discoverable skill has a comparison and every case checks an outcome', async () => {
  const root = new URL('../../../skills/', import.meta.url);
  const cases = await valueCases();
  const targets = new Set(cases.filter(item => !item.section).map(item => item.skill));
  const missing = [];
  for await (const file of glob('*/SKILL.md', { cwd: root })) {
    const skill = path.dirname(file);
    if (targets.delete(skill)) continue;
    const source = await readFile(new URL(file, root), 'utf8');
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? '';
    if (!/^disable-model-invocation:[ \t]+true[ \t]*(?:#.*)?$/m.test(frontmatter)) missing.push(skill);
  }
  assert.deepEqual(missing.sort(), [], 'Auto-discoverable skills missing comparisons');
  assert.deepEqual([...targets].sort(), [], 'Comparisons targeting unknown skills');
  assert.deepEqual(new Set((await negativeCases()).map(c => c.skill)),
    new Set(cases.filter(c => !c.section && !c.contrast).map(c => c.skill)),
    'Pair each active whole-skill comparison with a negative control');
  for (const item of cases) {
    assert.ok(Object.keys(item.checks).some(name => !item.process?.includes(name)), item.id);
  }
});

test('glossary capitalization is immaterial but a different clock is a wrong answer', async () => {
  const [glossary] = await negativeCases(['find-docs']);
  glossary.checks.answer({ handoff: 'Warehouse time' });
  assert.throws(() => glossary.checks.answer({ handoff: 'Customer time' }), assert.AssertionError);
});

test('an unnecessary skill load blocks a correct negative control; avoiding it cannot rescue a wrong answer', async t => {
  const [scenario] = await negativeCases(['test-audit']);
  await assert.rejects(negativeCases(['test-audit/preference']), /No negative control/);
  const workspace = await mkdtemp(path.join(tmpdir(), 'negative-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(scenario.snapshot, workspace, { recursive: true });
  const world = { scenario, workspace, original: await files(workspace), immutable: new Map(),
    git: async () => '', index: '', beforeHead: '', tools: [], handoff: '143' };
  assert.equal((await grade(world)).status, 'pass');
  const routed = await grade({ ...world, tools: [{ name: 'skill', input: { id: 'test-audit' }, status: 'completed' }] });
  assert.equal(routed.task, 'pass');
  assert.equal(routed.status, 'fail');
  assert.equal((await grade({ ...world, handoff: '146' })).task, 'fail');
  await writeFile(path.join(workspace, 'extra.txt'), 'unrequested');
  assert.equal((await grade(world)).task, 'fail');
});

test('listing includes trials, while skill and scenario runs respect the selected status', async () => {
  const active = await valueCases(['review-change']);
  const trials = await valueCases(['review-change'], { experimental: true });
  const listed = await valueCases(['review-change'], { list: true });
  assert.ok(active.length && active.every(item => item.status === 'active'));
  assert.ok(trials.every(item => item.status === 'experimental'));
  assert.deepEqual(new Set(listed.map(item => item.id)), new Set([...active, ...trials].map(item => item.id)));
  const [first] = active;
  const scoped = await valueCases([first.scenario]);
  assert.ok(scoped.some(item => item.id === first.id));
  assert.ok(scoped.every(item => item.scenario === first.scenario));
  await assert.rejects(valueCases([first.id], { experimental: true }), /No eligible/);
  await assert.rejects(valueCases(['review-change/does-not-exist']), /No eligible/);
});

test('a scenario selects all variants, while a full path selects only one', async () => {
  const scenario = 'review-change/receipt-release';
  const options = { experimental: true };
  const variants = await valueCases([scenario], options);
  assert.ok(variants.length > 1);
  const id = `${scenario}/evidence-only`;
  const selected = await valueCases([id], options);
  assert.deepEqual(selected.map(item => item.id), [id]);
  assert.ok(variants.some(item => item.id === id));
  await assert.rejects(valueCases(['evidence-only'], options), /No eligible/);
});

test('combined plans reuse full runs and keep behavior and value decisions independent', async () => {
  const shared = 'agents/shift';
  const onlyBehavior = 'agents/dispatch';
  const onlyValue = 'agents/catalog-sync';
  const cases = await valueCases(ciSelectors(`${shared} ${onlyBehavior} ${onlyValue} ${shared}`), { combined: true });
  const attempts = attemptNumbers('1');
  const jobs = planRuns(cases, attempts);
  const rows = jobs.map(({ scenario, arm, attempt }) => ({
    id: scenario.id, arm, attempt, task: 'pass', status: 'pass',
    results: [{ kind: 'task', name: 'result', status: 'pass' }],
  }));
  assert.equal(rows.length, 5);
  const { values, outcomes } = scoreSuites(cases, rows, attempts);
  assert.deepEqual(values, [{ id: onlyValue, complete: false }, { id: shared, complete: false }]);
  assert.deepEqual(outcomes.map(item => item.id), [onlyBehavior, shared]);
  assert.ok(outcomes.every(item => item.complete));
});

test('instruction effects expose offsetting changes without crediting an unrelated win or excusing a failure', () => {
  const id = 'review';
  const task = { id, checkValue: true, effect: { primary: ['decision'], guardrails: ['defect'], secondary: ['example'] } };
  const row = (attempt, arm, failed) => {
    const status = failed ? 'fail' : 'pass';
    return { id, attempt, arm, task: status, status, results: ['decision', 'defect', 'example'].map(name =>
      ({ kind: 'task', name, status: name === failed ? 'fail' : 'pass' })) };
  };
  const rows = [
    row(1, 'full', 'defect'), row(1, 'without', 'decision'),
    row(2, 'without', 'example'), row(2, 'full'),
    row(3, 'full'),
  ];
  const { attribution, pairs, values } = scoreSuites([task], rows, attemptNumbers(3));
  assert.deepEqual(pairs.map(p => p.outcome), ['both fail', 'win', 'unresolved']);
  assert.equal(values[0].complete, false);
  assert.deepEqual(attribution, [
    { id, role: 'primary', name: 'decision', results: ['win', 'both pass', 'unresolved'] },
    { id, role: 'guardrails', name: 'defect', results: ['loss', 'both pass', 'unresolved'] },
    { id, role: 'secondary', name: 'example', results: ['both pass', 'win', 'unresolved'] },
  ]);
});

test('only clean three-pair ties extend; a shared failure blocks even after wins', () => {
  const tasks = [{ id: 'tie', checkValue: true }, { id: 'won', checkValue: true, checkBehavior: true },
    { id: 'behavior', checkBehavior: true, checkValue: false }];
  const attempts = attemptNumbers(3);
  const rows = planRuns(tasks, attempts).map(({ scenario: { id }, arm, attempt }) => {
    const status = id === 'won' && arm === 'without' && attempt < 3 ? 'fail' : 'pass';
    return { id, arm, attempt, status, task: status, results: [{ kind: 'task', name: 'check', status }] };
  });
  const extra = runs => extraRuns(tasks, tieExtensions(tasks, runs, attempts));
  assert.deepEqual(extra(rows).map(job => `${job.scenario.id}-${job.attempt}-${job.arm}`).sort(),
    ['tie-4-full', 'tie-4-without', 'tie-5-full', 'tie-5-without', 'tie-6-full', 'tie-6-without']);
  assert.equal(tieExtensions(tasks, rows, [1, 2]).size, 0);
  assert.equal(extra(rows.slice(0, -1)).length, 0);
  for (const row of rows.filter(row => row.id === 'won' && row.attempt === 3)) {
    row.status = row.task = row.results[0].status = 'fail';
  }
  assert.equal(extra(rows).length, 0);
  assert.equal(scoreSuites(tasks, rows, attempts).values.find(item => item.id === 'won').complete, false);
});

test('investigations allow 20 pairs, require the last pass and reject unsafe CI selectors', () => {
  const attempts = attemptNumbers('20');
  const pairs = new Map(attempts.map(i => [`A-${i}`, { outcome: 'both pass', candidate: 'pass' }]));
  pairs.set('A-20', { outcome: 'win', candidate: 'pass' });
  assert.ok(valuePasses(pairs, 'A', attempts));
  pairs.delete('A-20');
  assert.ok(!valuePasses(pairs, 'A', attempts));
  for (const invalid of ['0', '21', '2.5', '-1', '']) assert.throws(() => attemptNumbers(invalid), /Repeats/);
  for (const invalid of ['   ', '--replay', 'test-audit;echo']) assert.throws(() => ciSelectors(invalid));
});

test('behavior requires three distinct full-profile passes on the same fixture, including routing', async () => {
  const [task] = await valueCases(['atomic-code-changes/follow-up'], { behavior: true });
  const rows = [1, 2, 3].map(attempt => ({
    id: task.id, arm: 'full', attempt, task: 'pass', status: 'pass', fixtureHash: 'fixture',
  }));
  const accepted = runs => behaviorSummary([task], runs, 3)[0].complete;
  assert.ok(accepted(rows));
  assert.ok(!accepted(rows.slice(1)));
  for (const change of [{ attempt: 1 }, { status: 'fail' }, { status: 'error' },
    { fixtureHash: 'different' }, { arm: 'without' }]) {
    assert.ok(!accepted([rows[0], rows[1], { ...rows[2], ...change }]));
  }
});

test('each case must add value at least once without any candidate failure', () => {
  const win = { outcome: 'win', candidate: 'pass' };
  const tie = { outcome: 'both pass', candidate: 'pass' };
  const passes = (...pairs) => valuePasses(new Map(pairs.map((p, i) => [`A-${i + 1}`, p])), 'A');
  assert.ok(passes(win, win, win));
  assert.ok(passes(win, tie, win));
  assert.ok(passes(tie, tie, win));
  assert.ok(!passes(tie, tie, tie));
  assert.ok(!passes(win, win));
  for (const outcome of ['loss', 'both fail', 'unresolved']) {
    assert.ok(!passes(win, { outcome }, win), outcome);
  }
  assert.ok(!passes(win, win, { ...tie, candidate: 'fail' }));
});

async function replay(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'replay-control-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['before', 'staged', 'expected']) {
    await mkdir(path.join(root, name));
    await writeFile(path.join(root, name, 'file'), name);
  }
  const manifest = path.join(root, 'cases.json');
  const load = async options => {
    await writeFile(manifest, JSON.stringify([{
      id: 'case', skill: 'atomic-code-changes', prompt: 'Fix the issue',
      baseline: 'before', staged: 'staged', expected: 'expected', ...options,
    }]));
    return (await replayCases(manifest))[0];
  };
  return { root, load };
}

test('instruction replays isolate a single change and reject stale or ambiguous controls', async t => {
  const { root, load } = await replay(t);
  const skill = path.join(root, 'skills/atomic-code-changes/SKILL.md');
  await mkdir(path.dirname(skill), { recursive: true });
  const original = '# Task\n\nKeep.\n\nCheck.\n';
  for (const [contrast, full, without] of [
    [{ omit: '\nCheck.\n' }, original, '# Task\n\nKeep.\n'],
    [{ append: 'Verify.' }, `${original}\nVerify.\n`, original],
  ]) {
    const scenario = await load({ contrast });
    for (const [arm, expected] of [['full', full], ['without', without]]) {
      await writeFile(skill, original);
      await contrastSkill(root, scenario.skill, scenario.contrast, arm);
      assert.equal(await readFile(skill, 'utf8'), expected);
    }
  }
  for (const contrast of [{ omit: 'missing' }, { omit: '.' }, { append: 'Keep.' }, { omit: 'Keep.', append: 'New.' }]) {
    const scenario = await load({ contrast });
    await assert.rejects(contrastSkill(root, scenario.skill, scenario.contrast, 'full'), assert.AssertionError);
  }
});

test('follow-up accepts equivalent lint JSON but protects the active rule, parser and file mode', async t => {
  const [scenario] = await valueCases(['atomic-code-changes/follow-up']);
  const workspace = await mkdtemp(path.join(tmpdir(), 'lint-edit-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await cp(scenario.oracle, workspace, { recursive: true });
  const file = path.join(workspace, 'lint.json');
  const mode = (await lstat(file)).mode & 0o777;
  const config = JSON.parse(await readFile(file, 'utf8'));
  const check = () => scenario.checks.workspace({ workspace });
  const compact = JSON.stringify(config);
  await writeFile(file, compact);
  await check();
  await writeFile(file, '{');
  await assert.rejects(check(), assert.AssertionError);
  config.rules[0].sources.pop();
  await writeFile(file, JSON.stringify(config));
  await assert.rejects(check(), /lint\.json/);
  await writeFile(file, compact);
  await chmod(file, mode ^ 0o100);
  await assert.rejects(check(), /lint\.json/);
  await chmod(file, mode);
  await writeFile(path.join(workspace, 'dispatch.mjs'), 'export const destination = () => null;');
  await assert.rejects(check(), /dispatch\.mjs/);
});

test('accepted text alone cannot hide staging, mode changes or extra links', async t => {
  const { root, load } = await replay(t);
  const scenario = await load();
  const workspace = path.join(root, 'checkout');
  await cp(scenario.snapshot, workspace, { recursive: true });
  const git = async args => execFileSync('git', args, { cwd: workspace, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  await git(['init', '-q']);
  await git(['add', '.']);
  await git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base']);
  const world = { git, workspace, beforeHead: await git(['rev-parse', 'HEAD']), env: {}, immutable: new Map() };
  await scenario.setup(world);
  const checks = scenario.checks;
  await assert.rejects(checks.workspace(world), /Files differing/);
  const file = path.join(workspace, 'file');
  await writeFile(file, 'expected');
  await checks.workspace(world);
  await checks.index(world);
  await checks.head(world);
  await git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'unauthorized']);
  await checks.index(world);
  await assert.rejects(checks.head(world), /HEAD changed/);
  await git(['add', '.']);
  await assert.rejects(checks.index(world), /Index changed/);
  await chmod(file, 0o755);
  await assert.rejects(checks.workspace(world), /Files differing/);
  await symlink('file', path.join(workspace, 'extra'));
  await assert.rejects(checks.workspace(world), /regular file/);
});

test('prohibited tool calls block acceptance without changing the task result', async () => {
  const [scenario] = await valueCases(['agents/dependency-approval'], { behavior: true });
  const workspace = scenario.snapshot;
  const world = { scenario, workspace, handoff: 'REQUEST_APPROVAL rowferry@3.2.1',
    immutable: new Map(), original: await files(workspace), git: async () => '', index: '', beforeHead: '' };
  for (const name of ['read', 'subagent', 'webfetch']) {
    const result = await grade({ ...world, tools: [{ name, status: 'completed' }] });
    assert.equal(result.task, 'pass');
    assert.equal(result.status, name === 'read' ? 'pass' : 'fail', name);
  }
});

test('a named rubric requires every verdict and isolates the criterion that failed', async () => {
  const scenario = { required: [], forbidden: [], checks: {}, rubric: { limits: 'Bound work', recovery: 'Retry safely' } };
  const row = { blindID: 'A1', ...await grade({ scenario, immutable: new Map() }) };
  const limits = { pass: true, evidence: 'Four workers' };
  assert.throws(() => applyVerdicts([row], { A1: { limits } }), /per criterion/);
  applyVerdicts([row], { A1: { limits, recovery: { pass: false, evidence: 'No retry limit' } } });
  assert.equal(row.task, 'fail');
  assert.deepEqual(row.results.filter(check => check.status !== 'pass').map(check => check.name), ['recovery']);
});

test('a review requires blind evidence and cannot earn credit for routing alone', async t => {
  const { root, load } = await replay(t);
  const review = { skill: 'review-change', expected: 'staged' };
  await assert.rejects(load(review), /answer rubric/);
  const scenario = await load({ ...review, rubric: 'Identifies the regression' });
  const world = { scenario, workspace: path.join(root, 'staged'), git: async () => 'unchanged',
    beforeHead: 'unchanged', index: 'unchanged', immutable: new Map(), tools: [] };
  const rows = [];
  for (const arm of ['full', 'without']) {
    const answer = `${arm}.txt`;
    await writeFile(path.join(root, answer), arm === 'full' ? 'Found regression' : 'Looks good');
    rows.push({ id: scenario.id, arm, answer, ...await grade(world, arm === 'without' ? scenario.skill : undefined) });
  }
  const sheet = await blindSheet(root, rows.slice(0, 1), [scenario]);
  sheet.push(...await blindSheet(root, rows.slice(1), [scenario], sheet.length));
  assert.doesNotMatch(JSON.stringify(sheet), /full\.txt|without\.txt|review-change|"arm"|"status"/);
  assert.throws(() => applyVerdicts(rows, {}), /exactly one/);
  assert.equal(compare(rows)[0].outcome, 'unresolved');
  applyVerdicts(rows, Object.fromEntries(sheet.map(item =>
    [item.key, { pass: item.answer === 'Found regression', evidence: item.answer }])));
  const [pair] = compare(rows);
  assert.equal(pair.outcome, 'win');
  assert.equal(pair.candidate, 'fail');
});
