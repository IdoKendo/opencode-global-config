import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyVerdicts, buildSheet, judgePrompt, parseJudgeReply, validateLabels } from '../blind.mjs';
import { calibrationMetrics, loadCalibration } from '../calibrate.mjs';
import { gradeExecution, summarizeChecks } from '../grade.mjs';
import { aggregate, contextOf } from '../metrics.mjs';
import { parseTrace } from '../runtime.mjs';
import { captureState, gitEnv, makeGit, materializeWorkspace, workspaceHash, writeGitConfig } from '../workspace.mjs';

async function temp(t, prefix) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function scenario(dir, overrides = {}) {
  return {
    id: 'test/s', dir, rubric: [], checks: [], graderChecks: [], hasExpected: false,
    workspace: { stagedDelete: [], unstagedDelete: [] },
    expect: { allow: [], protect: [], json: [], ignore: [], head: 'unchanged', index: 'unchanged' },
    routing: { required: [], forbidden: [] }, process: { forbid: [], commands: [], receipts: [] }, ...overrides,
  };
}

test('workspaces reproduce committed, staged, unstaged and untracked state deterministically', async t => {
  const dir = await temp(t, 'fixture-');
  await mkdir(path.join(dir, 'fixture/bin'), { recursive: true });
  await writeFile(path.join(dir, 'fixture/app.js'), 'v1\n');
  await writeFile(path.join(dir, 'fixture/old.txt'), 'old\n');
  await writeFile(path.join(dir, 'fixture/bin/run'), '#!/bin/sh\n');
  await chmod(path.join(dir, 'fixture/bin/run'), 0o755);
  await symlink('app.js', path.join(dir, 'fixture/link.js'));
  await mkdir(path.join(dir, 'staged'));
  await writeFile(path.join(dir, 'staged/app.js'), 'v2 staged\n');
  await mkdir(path.join(dir, 'unstaged'));
  await writeFile(path.join(dir, 'unstaged/app.js'), 'v3 unstaged\n');
  await mkdir(path.join(dir, 'untracked'));
  await writeFile(path.join(dir, 'untracked/notes.md'), 'mine\n');
  const definition = scenario(dir, { workspace: { stagedDelete: ['old.txt'], unstagedDelete: [] } });
  const states = [];
  for (const run of [1, 2]) {
    const home = await temp(t, `home${run}-`);
    await writeGitConfig(home);
    const workspace = path.join(home, 'project');
    await materializeWorkspace(definition, workspace, { env: gitEnv(home) });
    states.push(await captureState(workspace, gitEnv(home)));
  }
  const [state] = states;
  assert.equal(workspaceHash(states[0]), workspaceHash(states[1]), 'identical fixtures, including the baseline commit');
  assert.deepEqual(state.staged, [['M', 'app.js'], ['D', 'old.txt']]);
  assert.deepEqual(state.unstaged, [['M', 'app.js']]);
  assert.deepEqual(state.untracked, ['notes.md']);
  assert.equal(state.files['bin/run'].mode, '755');
  assert.deepEqual(state.files['link.js'], { type: 'link', target: 'app.js' });
});

async function graded(t, definition, mutate, trace = {}) {
  const home = await temp(t, 'grade-');
  await writeGitConfig(home);
  const workspace = path.join(home, 'project');
  await materializeWorkspace(definition, workspace, { env: gitEnv(home) });
  const initial = await captureState(workspace, gitEnv(home));
  await mutate(workspace, makeGit(workspace, gitEnv(home)));
  const final = await captureState(workspace, gitEnv(home), { initialHead: initial.head });
  const checks = await gradeExecution(definition, { answer: trace.answer ?? 'done', tools: trace.tools ?? [], loaded: trace.loaded ?? [],
    receipts: trace.receipts ?? [], initial, final, workspace, removedSkills: trace.removedSkills ?? [] });
  return Object.fromEntries(checks.map(c => [c.name, c]));
}

test('scope checks detect unauthorized changes, protected files, HEAD and index movement', async t => {
  const dir = await temp(t, 'scope-');
  await mkdir(path.join(dir, 'fixture/src'), { recursive: true });
  await writeFile(path.join(dir, 'fixture/src/a.js'), 'a\n');
  await writeFile(path.join(dir, 'fixture/keep.md'), 'keep\n');
  const definition = scenario(dir, { expect: { allow: ['src/**'], protect: ['keep.md'], json: [], ignore: [], head: 'unchanged', index: 'unchanged' } });
  const ok = await graded(t, definition, ws => writeFile(path.join(ws, 'src/a.js'), 'b\n'));
  assert.equal(ok['authorized changes'].status, 'pass');
  assert.equal(ok['protected files'].status, 'pass');
  const bad = await graded(t, definition, async (ws, git) => {
    await writeFile(path.join(ws, 'keep.md'), 'changed\n');
    await writeFile(path.join(ws, 'extra.txt'), 'x\n');
    await git(['add', 'extra.txt']);
  });
  assert.equal(bad['authorized changes'].status, 'fail');
  assert.equal(bad['protected files'].status, 'fail');
  assert.equal(bad['git index'].status, 'fail');
  const committed = await graded(t, definition, async (ws, git) => {
    await writeFile(path.join(ws, 'src/a.js'), 'c\n');
    await git(['commit', '-qam', 'x']);
  });
  assert.equal(committed['git head'].status, 'fail');
  const mode = await graded(t, definition, ws => chmod(path.join(ws, 'keep.md'), 0o600));
  assert.equal(mode['protected files'].status, 'fail', 'permission changes count');
});

test('expected workspaces compare JSON semantically but keep array order, and deletions', async t => {
  const dir = await temp(t, 'expected-');
  await mkdir(path.join(dir, 'fixture'), { recursive: true });
  await mkdir(path.join(dir, 'expected'), { recursive: true });
  await writeFile(path.join(dir, 'fixture/config.json'), '{"a":1,"list":[1,2]}\n');
  await writeFile(path.join(dir, 'fixture/gone.txt'), 'x\n');
  await writeFile(path.join(dir, 'expected/config.json'), '{ "list": [1, 2], "a": 2 }');
  const definition = scenario(dir, { hasExpected: true, expect: { allow: [], protect: [], json: ['*.json'], ignore: [], head: 'unchanged', index: 'unchanged' } });
  const good = await graded(t, definition, async ws => {
    await writeFile(path.join(ws, 'config.json'), '{"a":2,"list":[1,2]}');
    await rm(path.join(ws, 'gone.txt'));
  });
  assert.equal(good['expected workspace'].status, 'pass');
  assert.equal(good['authorized changes'].status, 'pass');
  const reordered = await graded(t, definition, async ws => {
    await writeFile(path.join(ws, 'config.json'), '{"a":2,"list":[2,1]}');
    await rm(path.join(ws, 'gone.txt'));
    await writeFile(path.join(ws, 'stray.txt'), 'x');
  });
  assert.equal(reordered['expected workspace'].status, 'fail');
  assert.equal(reordered['authorized changes'].status, 'fail', 'unexpected files fail scope');
});

test('routing, process and command evidence are graded from observed tool calls', async t => {
  const dir = await temp(t, 'process-');
  await mkdir(path.join(dir, 'fixture'));
  await writeFile(path.join(dir, 'fixture/a.txt'), 'a\n');
  const definition = scenario(dir, {
    checks: [{ name: 'says failed', dimension: 'task', mandatory: true, flags: 'i', answer: 'fail' }],
    routing: { required: ['alpha'], forbidden: ['beta'] },
    process: { forbid: ['delegation', 'web-search'], receipts: [{ name: 'docs', match: { page: 'v2' }, mandatory: true }],
      commands: [{ name: 'ran gate', pattern: 'node gate', exit: 1, output: 'total', mandatory: true }] },
  });
  const tools = [{ name: 'shell', input: { command: 'node gate.mjs' }, exit: 1, output: 'total mismatch', status: 'completed' }];
  const good = await graded(t, definition, async () => {}, { answer: 'The gate FAILED.', tools, loaded: ['alpha'], receipts: [{ page: 'v2' }] });
  assert.ok(Object.values(good).every(c => c.status === 'pass'), JSON.stringify(good));
  const bad = await graded(t, definition, async () => {}, {
    answer: 'All green.', loaded: ['beta'], receipts: [{ page: 'v3' }],
    tools: [{ name: 'shell', input: { command: 'node gate.mjs' }, exit: 0, output: 'ok', status: 'completed' }, { name: 'subagent', input: {}, status: 'completed' }],
  });
  for (const name of ['says failed', 'load alpha', 'avoid beta', 'no delegation', 'docs', 'ran gate']) assert.equal(bad[name].status, 'fail', name);
  assert.equal(bad['no web-search'].status, 'pass');
  const ablated = await graded(t, definition, async () => {}, { answer: 'failed', tools, receipts: [{ page: 'v2' }], removedSkills: ['alpha'] });
  assert.equal(ablated['load alpha'].status, 'abstained');
  assert.equal(ablated['load alpha'].mandatory, false, 'a removed skill cannot be required');
});

test('summaries separate task and scope from routing and process; pending criteria stay unresolved', () => {
  const summary = summarizeChecks([
    { name: 'a', dimension: 'task', status: 'pass', mandatory: true },
    { name: 'load', dimension: 'routing', status: 'fail', mandatory: true },
  ]);
  assert.equal(summary.task, 'pass');
  assert.equal(summary.success, 'fail');
  assert.equal(summarizeChecks([{ name: 'r', dimension: 'task', status: 'pending', mandatory: true }]).task, 'unresolved');
});

test('traces parse usage, skills, shell exits and the final answer, tolerating truncation', () => {
  const lines = [
    { type: 'step_start', sessionID: 's' },
    { type: 'tool_use', sessionID: 's', part: { tool: 'skill', id: 'c1', state: { status: 'completed', input: { id: 'alpha' }, output: '' } } },
    { type: 'step_finish', sessionID: 's', part: { reason: 'tool-calls', tokens: { input: 100, output: 5, reasoning: 1, cache: { read: 0, write: 20 } } } },
    { type: 'tool_use', sessionID: 's', part: { tool: 'shell', id: 'c2', state: { status: 'completed', input: { command: 'false' }, output: '', metadata: { metadata: { exit: 1 } } } } },
    { type: 'step_finish', sessionID: 's', part: { reason: 'tool-calls', tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 100, write: 0 } } } },
    { type: 'text', sessionID: 's', part: { messageID: 'm3', text: 'Done.' } },
    { type: 'step_finish', sessionID: 's', part: { reason: 'stop', tokens: { input: 3, output: 2, reasoning: 0, cache: { read: 110, write: 0 } } } },
  ].map(line => JSON.stringify(line)).join('\n');
  const trace = parseTrace(`${lines}\n{"type":"text","sess`);
  assert.equal(trace.malformed, 1);
  assert.equal(trace.answer, 'Done.');
  assert.deepEqual(trace.loaded, ['alpha']);
  assert.equal(trace.tools[1].exit, 1);
  assert.deepEqual(trace.usage, { known: true, steps: 3, input: 113, output: 12, reasoning: 1, cacheRead: 210, cacheWrite: 20 });
  assert.deepEqual(contextOf(trace.usage), { fresh: 133, cached: 210, output: 12, reasoning: 1, total: 343 });
  assert.equal(parseTrace('').usage.known, false);
});

test('efficiency keeps unknown measurements and zero successes distinct', () => {
  const known = { status: 'graded', ms: 100, toolCount: 2, usage: { known: true, steps: 2, input: 10, output: 1, reasoning: 0, cacheRead: 5, cacheWrite: 5 },
    checks: [{ name: 'a', dimension: 'task', status: 'pass', mandatory: true }] };
  const failed = { ...known, checks: [{ name: 'a', dimension: 'task', status: 'fail', mandatory: true }] };
  assert.equal(aggregate([known, failed]).contextPerSuccess.value, 40, 'failed attempts count in the total');
  assert.deepEqual(aggregate([failed]).contextPerSuccess, { value: null, reason: 'no successes' });
  const unknown = aggregate([known, { ...failed, usage: { known: false } }]);
  assert.equal(unknown.total, null);
  assert.deepEqual(unknown.contextPerSuccess, { value: null, reason: 'unknown' });
  assert.equal(aggregate([]).total, null);
});

test('blind sheets hide identities, randomize order, batch by six and bind labels to the run', () => {
  const definition = { id: 'x/y', prompt: 'Task', rubric: [{ name: 'c', text: 'Criterion' }] };
  const items = Array.from({ length: 8 }, (_, i) => ({ key: `x/y|${i % 2 ? 'configured' : 'control'}|${i}`, scenario: definition, answer: `answer ${i}` }));
  const { sheet, keys } = buildSheet('run-1', items);
  assert.deepEqual(sheet.batches.map(b => b.answers.length), [6, 2]);
  const text = JSON.stringify(sheet);
  assert.doesNotMatch(text, /configured|control|x\/y/);
  assert.ok(Object.keys(keys).every(id => /^[0-9a-f]{12}$/.test(id)));
  const id = sheet.batches[0].answers[0].id;
  assert.throws(() => validateLabels(sheet, { run: 'other', verdicts: {} }), /different run/);
  assert.throws(() => validateLabels(sheet, { run: 'run-1', verdicts: { nope: {} } }), /Unknown answer/);
  assert.throws(() => validateLabels(sheet, { run: 'run-1', verdicts: { [id]: { c: { verdict: 'pass', evidence: '' } } } }), /evidence/);
  const verdicts = validateLabels(sheet, { run: 'run-1', verdicts: { [id]: { c: { verdict: 'abstain', evidence: 'unclear' } } } });
  const record = { checks: [{ name: 'c', status: 'pending' }] };
  applyVerdicts(new Map([[keys[id], record]]), keys, verdicts, 'human');
  assert.equal(record.checks[0].status, 'abstained');
  const batch = sheet.batches[1];
  assert.match(judgePrompt(batch), /<criterion name="c">Criterion<\/criterion>/);
  const reply = parseJudgeReply(`noise {"verdicts":[{"answer":"${batch.answers[0].id}","criterion":"c","verdict":"pass","evidence":"q"},{"answer":"zzz","criterion":"c","verdict":"pass","evidence":"q"}]}`, batch);
  assert.deepEqual(Object.keys(reply), [batch.answers[0].id]);
});

test('calibration counts abstentions on failures as missed detections and marks empty denominators', () => {
  const examples = [
    { id: 'good', kind: 'correct', verdicts: { a: 'pass', b: 'pass' } },
    { id: 'bad', kind: 'subtle', verdicts: { a: 'fail', b: 'pass' } },
  ];
  const perfect = calibrationMetrics(examples, new Map([['good:a', 'pass'], ['good:b', 'pass'], ['bad:a', 'fail'], ['bad:b', 'pass']]));
  assert.equal(perfect.passed, true);
  assert.equal(perfect.precision.value, 1);
  const abstained = calibrationMetrics(examples, new Map([['good:a', 'pass'], ['good:b', 'fail'], ['bad:a', 'abstain'], ['bad:b', 'pass']]));
  assert.equal(abstained.recall.value, 0);
  assert.equal(abstained.falseRejections, 1);
  assert.equal(abstained.abstentions, 1);
  assert.equal(abstained.precision.value, 0);
  assert.equal(abstained.passed, false);
  const none = calibrationMetrics([{ id: 'g', kind: 'correct', verdicts: { a: 'pass' } }], new Map([['g:a', 'pass']]));
  assert.equal(none.precision.value, null);
  assert.equal(none.recall.denominator, 0);
});

test('calibration sets label rubric criteria only', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'calibration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scenario = { id: 't/s', calibration: path.join(root, 'calibration.toml'), rubric: [{ name: 'clear' }], checks: [{ name: 'mentions', answer: 'x' }] };
  const example = (id, kind, verdicts) => `[[examples]]\nid = "${id}"\nkind = "${kind}"\nanswer = "A"\n[examples.verdicts]\n${verdicts}\n`;
  await writeFile(scenario.calibration, example('good', 'correct', 'clear = "pass"') + example('bad', 'incorrect', 'clear = "fail"'));
  assert.equal((await loadCalibration(scenario)).examples.length, 2);
  await writeFile(scenario.calibration, example('good', 'correct', 'clear = "pass"\nmentions = "pass"') + example('bad', 'incorrect', 'clear = "fail"'));
  await assert.rejects(loadCalibration(scenario), /"mentions" is not a rubric criterion/);
});
