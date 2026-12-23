import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Handlebars from 'handlebars';
import models from '../../models.json' with { type: 'json' };
import { prepare, runAgent, finish } from './harness.mjs';
import { catalog, configure, fingerprint, prepareShell } from './profile.mjs';
import { attemptNumbers, attributionLine, grade, scoreSuites, summarize, tieExtensions, usage } from './score.mjs';
import { answersPerJudge, blindSheet, applyVerdicts, gradeSheet } from './blind.mjs';
import { ciSelectors, extraRuns, planRuns } from './plan.mjs';
import { metrics, reliability, reliabilityLine } from './metrics.mjs';
import { contrastSkill, replayCases } from './replay.mjs';
import { negativeCases, valueCases } from './catalog.mjs';

const { values, positionals } = parseArgs({
  options: { auth: { type: 'string' }, paired: { type: 'boolean' }, behavior: { type: 'boolean' }, preflight: { type: 'boolean' },
    combined: { type: 'boolean' }, negative: { type: 'boolean' }, repeats: { type: 'string' },
    experimental: { type: 'boolean' }, all: { type: 'boolean' }, manual: { type: 'boolean' },
    list: { type: 'boolean' }, score: { type: 'string' }, replay: { type: 'string' } },
  allowPositionals: true,
});
const behavior = values.behavior;
if (values.negative) assert.ok(!behavior && !values.combined && !values.paired && !values.experimental
  && !values.replay && !values.all && !values.manual && !values.score, 'Negative controls are standalone');
if (values.combined) assert.ok(!behavior && !values.paired && !values.experimental && !values.replay && !values.all,
  'Combined runs use active value cases and all behavior cases');
if (behavior) assert.ok(!values.paired && !values.replay && !values.experimental && !values.all && !values.manual,
  'Behavior runs cannot use value-only options');
const saved = values.score && JSON.parse(await readFile(path.join(values.score, 'runs.json'), 'utf8'));
if (values.auth !== undefined) assert.ok(['subscription', 'api-key'].includes(values.auth), 'Use --auth subscription or --auth api-key');
const auth = saved ? saved.auth : values.preflight ? undefined : values.auth ?? 'subscription';
if (saved) assert.ok(Object.keys(values).every(key => key === 'score' || key === 'paired') && !positionals.length,
  'Use --score with the run directory only');
if (values.all) assert.ok(values.list && !values.experimental, 'Use --all with --list only');
if (values.replay) assert.ok(!values.all && !values.experimental, 'Status filters apply to the catalog only');
let cases = saved?.tasks;
if (values.replay) {
  const pool = await replayCases(values.replay);
  assert.equal(new Set(pool.map(item => item.id)).size, pool.length, 'Duplicate case ID');
  for (const id of positionals) assert.ok(pool.some(item => item.id === id), `Unknown case: ${id}`);
  cases = pool.filter(item => !positionals.length || positionals.includes(item.id))
    .map(item => ({ ...item, checkValue: true }));
}
const catalogCases = values.negative ? negativeCases : valueCases;
cases ??= await catalogCases([...positionals, ...ciSelectors(process.env.AGENT_TEST_CASES)], values);
assert.ok(cases.length, 'No eligible cases');
const model = saved?.model ?? (process.env.AGENT_TEST_MODEL || models.groupLead);
const mode = saved?.mode ?? (values.preflight ? 'preflight' : values.negative ? 'negative'
  : values.combined ? 'combined' : behavior ? 'behavior' : 'paired');
const attempts = attemptNumbers(saved ? saved.repeats : values.repeats ?? process.env.AGENT_TEST_REPEATS);
const repeats = attempts.length;
const selected = cases.filter(item => item.checkBehavior || item.checkValue);
const extendTies = saved ? saved.extendTies : repeats === 3 && !values.manual && !values.replay
  && !values.experimental && !values.preflight && selected.some(item => item.checkValue);
const jobs = saved ? [] : planRuns(selected, values.preflight ? [1] : attempts);
if (!saved) {
  const grading = values.manual || values.replay ? 0
    : selected.filter(item => item.rubric).length * Math.ceil(2 * repeats / answersPerJudge);
  const plan = values.preflight ? 'setup only' : `${jobs.length} runs · ${repeats} attempts · ${grading} judge calls`;
  console.log(`${model} · ${selected.length}/${cases.length} cases selected · ${plan}`);
  if (extendTies) console.log('All-pass ties only: three additional pairs per tied case, once.');
  for (const item of cases) {
    const scope = item.instruction ?? item.section ?? (item.contrast ? 'proposal' : 'skill');
    const label = item.scenario ? item.id : `${item.skill} · ${item.id}`;
    const suite = values.negative ? 'negative' : item.checkBehavior ? (item.checkValue ? 'both' : 'behavior') : item.status ?? 'private';
    console.log(`  ${suite.padEnd(12)} ${label} · ${scope}`);
    if (item.title) console.log(`    ${item.title}`);
  }
  if (values.list) process.exit(0);
  assert.ok(jobs.length, 'No eligible runs');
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
    if (values.negative) assert.ok(skills.some(s => s.id === skill && s.autoinvoke !== false),
      `${id}: target skill must be available for automatic routing`);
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

let planned = saved?.planned ?? jobs.length;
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
const tasks = saved?.tasks ?? cases.map(({ id, skill, prompt, title, rubric, effect, checkValue, checkBehavior, definitionHash }) => ({
  id, skill, prompt, title, rubric, effect, checkValue, checkBehavior, definitionHash,
}));
const judges = [];
const sheet = [];
const verdicts = {};
const ungraded = [];
async function batch() {
  const start = rows.length;
  await Promise.all(Array.from({ length: 3 }, worker));
  if (!blind) return;
  const current = rows.slice(start);
  const entries = await blindSheet(output, current, tasks, sheet.length);
  sheet.push(...entries);
  ungraded.push(...structuredClone(current));
  if (!sheet.length) return;
  const run = path.basename(output);
  await writeFile(path.join(output, 'runs.json'), JSON.stringify({
    run, model, mode, auth, repeats, extendTies, planned, tasks, rows: ungraded,
  }));
  await writeFile(path.join(output, 'answers.json'), JSON.stringify({ run, sheet }, null, 2));
  if (values.manual || values.replay) {
    console.log(`Pending blind review: ${output}/answers.json`);
    process.exit(1);
  }
  if (entries.length) {
    const graded = await gradeSheet(entries, model, auth);
    judges.push(...graded.judges);
    applyVerdicts(current, graded.labels);
    Object.assign(verdicts, graded.labels);
  }
  await writeFile(path.join(output, 'labels.json'), JSON.stringify({ run, verdicts }, null, 2));
}

function configurationChanged() {
  const configs = Map.groupBy(rows, row => row.contrast ? `${row.arm}:case:${row.id}`
    : row.arm === 'full' ? 'full' : `without:${row.skill}`);
  return [...configs.values()].some(group => new Set(group.map(row => row.configHash)).size > 1);
}

if (saved) {
  const labels = JSON.parse(await readFile(path.join(output, 'labels.json'), 'utf8'));
  assert.equal(labels.run, saved.run, 'Labels belong to a different run');
  applyVerdicts(rows, labels.verdicts);
} else await batch();
const extended = extendTies ? tieExtensions(tasks, rows, attempts) : new Set();
if (!saved && extended.size && !configurationChanged()) {
  jobs.push(...extraRuns(selected, extended));
  planned += jobs.length;
  await batch();
}
rows.sort((a, b) => a.dir.localeCompare(b.dir));
const { pairs, outcomes, values: valueResults, headline, attribution } =
  scoreSuites(mode === 'preflight' ? [] : tasks, rows, attempts, extended);
const changed = configurationChanged();
const blocked = changed || rows.length !== planned
  || valueResults.some(item => !item.complete)
  || outcomes.some(item => !item.complete)
  || rows.some(row => ['pending', 'error'].includes(row.status) || (row.arm === 'full' && row.status === 'fail'));
const report = { mode, model, auth, repeats, extendTies, planned, tasks, rows, pairs, summary: summarize(pairs), outcomes,
  valueResults, attribution, judges, metrics: values.preflight ? [] : metrics(rows, judges),
  status: blocked ? 'blocked' : 'complete', notes: [] };
if (changed) {
  report.notes.push('The runtime configuration changed between attempts. The comparison is invalid.');
  console.error(report.notes[0]);
} else if (mode !== 'preflight') {
  report.notes.push(headline);
  console.log(headline);
  report.reliability = reliability(tasks, rows, attempts.length);
  const line = reliabilityLine(report.reliability);
  report.notes.push(line);
  console.log(line);
  if (mode === 'negative') {
    const checked = rows.filter(row => row.results.some(check => check.kind === 'routing'));
    const activated = checked.filter(row => row.results.some(check => check.kind === 'routing' && check.status === 'fail'));
    const rate = checked.length ? `${(100 * activated.length / checked.length).toFixed(1)}%` : 'unknown';
    report.routing = { checked: checked.length, falseActivations: activated.length, ungraded: planned - checked.length };
    const routing = `Target skill false activations: ${activated.length}/${checked.length} (${rate}) · Ungraded: ${report.routing.ungraded}`;
    report.notes.push(routing);
    console.log(routing);
  }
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
for (const item of attribution) console.log(attributionLine(item));
if (report.metrics.length) {
  const { input, cached, output: generated, ms } = report.metrics.at(-1);
  console.log(`Parent tokens: ${input} input · ${cached} cached reads · ${generated} output · ${ms} ms summed duration`);
}
console.log(`${report.status} · ${rows.length}/${planned} · ${output}/report.html`);
if (blocked) process.exitCode = 1;
