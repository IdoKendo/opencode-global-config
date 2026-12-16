import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Handlebars from 'handlebars';
import { prepare, runAgent, finish } from './harness.mjs';
import { catalog, configure, fingerprint, prepareShell } from './profile.mjs';
import { attempts, behaviorSummary, compare, grade, summarize, usage, valuePasses } from './score.mjs';
import { blindSheet, applyVerdicts, gradeSheet } from './blind.mjs';
import { contrastSkill, replayCases } from './replay.mjs';
import { valueCases } from './catalog.mjs';

const { values, positionals } = parseArgs({
  options: { auth: { type: 'string' }, paired: { type: 'boolean' }, behavior: { type: 'boolean' }, preflight: { type: 'boolean' },
    experimental: { type: 'boolean' }, all: { type: 'boolean' }, manual: { type: 'boolean' },
    list: { type: 'boolean' }, score: { type: 'string' }, replay: { type: 'string' } },
  allowPositionals: true,
});
const behavior = values.behavior;
if (behavior) assert.ok(!values.paired && !values.replay && !values.experimental && !values.all && !values.manual,
  'Use --behavior only with case selectors, --list or --preflight');
const saved = values.score && JSON.parse(await readFile(path.join(values.score, 'runs.json'), 'utf8'));
if (values.auth !== undefined) assert.ok(['subscription', 'api-key'].includes(values.auth), 'Use --auth subscription or --auth api-key');
const auth = saved ? saved.auth : values.preflight ? undefined : values.auth ?? 'subscription';
if (saved) assert.ok(Object.keys(values).length === 1 && !positionals.length,
  'Use --score with the run directory only');
if (values.all) assert.ok(values.list && !values.experimental, 'Use --all with --list only');
if (values.replay) assert.ok(!values.all && !values.experimental, 'Status filters apply to the catalog only');
let cases = saved?.tasks;
if (values.replay) {
  const pool = await replayCases(values.replay);
  assert.equal(new Set(pool.map(item => item.id)).size, pool.length, 'Duplicate case ID');
  for (const id of positionals) assert.ok(pool.some(item => item.id === id), `Unknown case: ${id}`);
  cases = pool.filter(item => !positionals.length || positionals.includes(item.id));
}
cases ??= await valueCases(positionals, values);
assert.ok(cases.length, 'No eligible cases');
const model = saved?.model ?? process.env.AGENT_TEST_MODEL ?? 'openai/gpt-6.3-astra';
const mode = saved?.mode ?? (values.preflight ? 'preflight' : behavior ? 'behavior' : 'paired');
const repeats = values.preflight ? 1 : attempts.length;
if (!saved) {
  const selected = cases.filter(item => behavior || !item.status || item.status === (values.experimental ? 'experimental' : 'active'));
  const plan = values.preflight ? 'setup only' : behavior ? `${selected.length * repeats} runs · full profile only`
    : `${selected.length * repeats * 2} runs · ${repeats} pairs per selected case`;
  console.log(`${model} · ${selected.length}/${cases.length} ${behavior ? 'cases' : 'comparisons'} selected · ${plan}`);
  for (const item of cases) {
    const scope = item.instruction ?? item.section ?? (item.contrast ? 'proposal' : 'skill');
    const label = item.scenario ? item.id : `${item.skill} · ${item.id}`;
    console.log(`  ${(item.status ?? 'private').padEnd(12)} ${label} · ${scope}`);
    if (item.title) console.log(`    ${item.title}`);
  }
  if (values.list) process.exit(0);
  if (auth === 'api-key') assert.ok(process.env.OPENAI_API_KEY?.trim(), 'Set OPENAI_API_KEY for --auth api-key');
  if (values.replay) assert.ok(process.env.AGENT_TEST_ARTIFACTS, 'Set a private AGENT_TEST_ARTIFACTS directory');
}
const root = path.resolve(process.env.AGENT_TEST_ARTIFACTS ?? 'logs/skill-evals');
await mkdir(root, { recursive: true });
const blind = cases.some(item => item.rubric);
const output = values.score ?? await mkdtemp(path.join(root, `replay-${mode}-`));
const render = Handlebars.compile(await readFile(new URL('report.hbs', import.meta.url), 'utf8'));
console.log(`${mode} · ${model} · ${auth ?? 'offline'} · ${output}`);

async function run(scenario, arm, attempt) {
  const { id, skill } = scenario;
  const dir = `${id.replaceAll('/', '--')}-${attempt}-${arm}`;
  const removed = arm === 'without' && !scenario.section && !scenario.contrast ? skill : undefined;
  const omitSection = arm === 'without' ? scenario.section : undefined;
  const world = { artifact: path.join(output, dir), model, auth };
  const row = { id, skill, dir, arm, attempt, task: 'unknown', status: 'error', results: [] };
  if (scenario.contrast) row.contrast = true;
  let stage = 'setup';
  let start;
  try {
    assert.ok(scenario.rubric || Object.keys(scenario.checks).length, `No checks for ${id}`);
    await prepare(world, id, { scenario, configure: root => configure(world, root, removed, omitSection) });
    if (scenario.contrast) await contrastSkill(world.config, skill, scenario.contrast, arm);
    await scenario.setup?.(world);
    await prepareShell(world);
    row.fixtureHash = await fingerprint(world.workspace);
    if (scenario.snapshot) row.fixtureHash += `:${await fingerprint(scenario.snapshot)}`;
    if (scenario.oracle) row.fixtureHash += `:${await fingerprint(scenario.oracle)}`;
    row.configHash = await fingerprint(world.config);
    const skills = await catalog(world);
    row.catalogBytes = Buffer.byteLength(JSON.stringify(skills));
    await writeFile(path.join(world.artifact, 'catalog.json'), JSON.stringify(skills, null, 2));
    if (values.preflight) {
      row.status = 'ready';
    } else {
      stage = 'execution';
      start = Date.now();
      await runAgent(world);
      row.ms = Date.now() - start;
      await writeFile(path.join(world.artifact, 'answer.txt'), world.handoff);
      row.answer = `${dir}/answer.txt`;
      row.calls = world.tools.length;
      row.loaded = world.tools.filter(t => t.name === 'skill' && t.status === 'completed')
        .map(t => t.input.id ?? t.input.name);
      Object.assign(row, usage(world.agentEvents));
      stage = 'grading';
      Object.assign(row, await grade(world, removed));
      assert.equal(await fingerprint(world.config), row.configHash, 'Runtime configuration changed');
    }
  } catch (error) {
    if (start && !row.ms) row.ms = Date.now() - start;
    row.status = 'error';
    row.error = `${stage}: ${error.message.slice(0, 1500)}`;
  } finally {
    await finish(world, row);
  }
  if (!blind) {
    console.log(id, attempt, arm, row.status, row.error ?? row.results.filter(c => c.status !== 'pass').map(c => c.name).join(', '));
  }
  return row;
}

const jobs = [];
for (let attempt = 1; !saved && attempt <= repeats; attempt++) {
  for (const [index, scenario] of cases.entries()) {
    const arms = behavior ? ['full'] : ['full', 'without'];
    if ((index + attempt) % 2 === 0) arms.reverse();
    for (const arm of arms) jobs.push({ scenario, arm, attempt });
  }
}
const planned = saved?.planned ?? jobs.length;
const rows = saved?.rows ?? [];
async function worker() {
  while (jobs.length) {
    const { scenario, arm, attempt } = jobs.shift();
    const row = await run(scenario, arm, attempt);
    rows.push(row);
    if (row.error && !values.preflight) {
      jobs.length = 0;
    }
  }
}
if (!saved) await Promise.all(Array.from({ length: 3 }, worker));
rows.sort((a, b) => a.dir.localeCompare(b.dir));
const tasks = saved?.tasks ?? cases.map(({ id, skill, prompt, title, rubric }) => ({
  id, skill, prompt, title, rubric,
}));
if (saved) {
  const labels = JSON.parse(await readFile(path.join(output, 'labels.json'), 'utf8'));
  assert.equal(labels.run, saved.run, 'Labels belong to a different run');
  applyVerdicts(rows, labels.verdicts);
} else if (blind && rows.some(row => row.status === 'pending')) {
  const sheet = await blindSheet(output, rows, tasks);
  const run = path.basename(output);
  await writeFile(path.join(output, 'runs.json'), JSON.stringify({ run, model, mode, auth, planned, tasks, rows }));
  await writeFile(path.join(output, 'answers.json'), JSON.stringify({ run, sheet }, null, 2));
  if (values.manual || values.replay) {
    console.log(`Pending blind review: ${output}/answers.json`);
    process.exit(1);
  }
  const verdicts = await gradeSheet(sheet, model, auth);
  applyVerdicts(rows, verdicts);
  await writeFile(path.join(output, 'labels.json'), JSON.stringify({ run, verdicts }, null, 2));
}
const pairs = mode === 'paired' ? compare(rows) : [];
const outcomes = mode === 'behavior' ? behaviorSummary(tasks, rows, repeats) : [];
const configs = Map.groupBy(rows, row => row.contrast ? `${row.arm}:case:${row.id}`
  : row.arm === 'full' ? 'full' : `without:${row.skill}`);
const changed = [...configs.values()].some(group => new Set(group.map(row => row.configHash)).size > 1);
const byKey = new Map(pairs.map(pair => [pair.key, pair]));
const blocked = changed || rows.length !== planned
  || (mode === 'paired' && tasks.some(({ id }) => !valuePasses(byKey, id)))
  || outcomes.some(item => !item.complete)
  || rows.some(row => ['pending', 'error'].includes(row.status) || (row.arm === 'full' && row.status === 'fail'));
const report = { mode, model, auth, planned, tasks, rows, pairs, summary: summarize(pairs), outcomes,
  status: blocked ? 'blocked' : 'complete', notes: [] };
if (changed) {
  report.notes.push('The runtime configuration changed between attempts. The comparison is invalid.');
  console.error(report.notes[0]);
}
if (rows.some(row => row.blindID)) {
  if (!saved) report.notes.push(`Automatic blind grading: ${model}.`);
  report.notes.push('Prose was judged against the displayed criteria with arm labels hidden. '
    + 'These development results require independent human calibration before qualification.');
  for (const row of rows.filter(item => item.blindID)) {
    await writeFile(path.join(output, row.dir, 'graded.json'), JSON.stringify(row, null, 2));
  }
}
await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
await writeFile(path.join(output, 'report.html'), render(report));
for (const pair of pairs) console.log(`${pair.key} · ${pair.outcome}`);
console.log(`${report.status} · ${rows.length}/${planned} · ${output}/report.html`);
if (blocked) process.exitCode = 1;
