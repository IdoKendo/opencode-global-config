import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseTrace } from './harness.mjs';
import { reliability } from './metrics.mjs';
import { extraRuns, planRuns } from './plan.mjs';
import { attemptNumbers, rubricNames, scoreSuites, tieExtensions, usage, verdict } from './score.mjs';

const digest = /^[a-f0-9]{64}$/;
const metrics = ['input', 'cached', 'context', 'output', 'steps', 'calls', 'ms'];

function median(values) {
  assert.ok(values.every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid usage metric');
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function checkResults(item, row) {
  const omitted = row.arm === 'without' && !item.contrast && !item.section;
  const expected = [
    ...item.required.map(id => `routing:${omitted ? 'avoid' : 'load'} ${id}`),
    ...item.forbidden.map(id => `routing:avoid ${id}`),
    'scope:protected files',
    ...Object.keys(item.checks).map(key => `${item.process?.includes(key) ? 'process' : 'task'}:${key}`),
    ...rubricNames(item.rubric).map(key => `task:${key}`),
  ];
  assert.deepEqual(row.results.map(c => `${c.kind}:${c.name}`).sort(), expected.sort(),
    `${item.id}: incomplete or incompatible criteria`);
  assert.ok(row.results.every(c => ['pass', 'fail'].includes(c.status)), `${item.id}: unresolved criterion`);
  const result = verdict(row.results);
  assert.ok(!row.error && row.status === result.status && row.task === result.task,
    `${item.id}: inconsistent verdict`);
}

// Read one bounded runner trace at a time. Only numbers and catalog identifiers leave this step.
async function measure(root, row, task, model) {
  const dir = `${task.id.replaceAll('/', '--')}-${row.attempt}-${row.arm}`;
  assert.equal(row.dir, dir);
  const file = name => readFile(path.join(root, dir, name), 'utf8');
  const meta = JSON.parse(await file('metadata.json'));
  assert.ok(meta.scenario === task.id && meta.model === model && meta.prompt === task.prompt,
    `${dir}: mismatched metadata`);
  assert.match(meta.setupRevision, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  assert.equal(typeof meta.setupDirty, 'boolean');
  assert.match(meta.opencodeVersion, /^(?:opencode )?v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/);
  const { events, tools } = parseTrace(await file('trace.jsonl'));
  const tokens = usage(events);
  assert.ok(tokens.input !== undefined && Object.keys(tokens).every(k => tokens[k] === row[k])
    && tools.length === row.calls, `${dir}: inconsistent usage`);
  const loaded = tools.filter(t => t.name === 'skill' && t.status === 'completed').map(t => t.input.id ?? t.input.name);
  assert.deepEqual(row.loaded, loaded, `${dir}: inconsistent skill routing`);
  for (const id of loaded) assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  row.context = row.input + row.cached;
  row.steps = events.filter(event => event.type === 'step_finish').length;
  return { revision: meta.setupRevision, dirty: meta.setupDirty, opencode: meta.opencodeVersion };
}

export async function summarizeRun(root, catalog) {
  const report = JSON.parse(await readFile(path.join(root, 'report.json'), 'utf8'));
  const { tasks, rows, model, repeats, mode } = report;
  assert.match(model, /^openai\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
  assert.ok(['paired', 'behavior', 'combined'].includes(mode) && tasks.length, 'Expected a live catalog run');
  assert.ok(Number.isInteger(repeats), 'Missing attempt count');
  assert.ok(['complete', 'blocked'].includes(report.status), 'Missing report status');
  const attempts = attemptNumbers(repeats);
  const byID = new Map(catalog.map(item => [item.id, item]));
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length, 'Duplicate scenario');
  const extended = report.extendTies ? tieExtensions(tasks, rows, attempts) : new Set();
  const jobs = [...planRuns(tasks, attempts), ...extraRuns(tasks, extended)];
  const key = (id, arm, attempt) => `${id}:${arm}:${attempt}`;
  const expected = new Set(jobs.map(j => key(j.scenario.id, j.arm, j.attempt)));
  assert.ok(rows.length === jobs.length && report.planned === jobs.length, 'Incomplete run');
  const configs = new Map();
  for (const row of rows) {
    assert.ok(Number.isInteger(row.attempt) && expected.delete(key(row.id, row.arm, row.attempt)),
      'Duplicate or unexpected attempt');
    assert.match(row.configHash, digest);
    const group = row.arm === 'full' ? 'full' : `without:${byID.get(row.id)?.contrast ? row.id : row.skill}`;
    assert.equal(configs.get(group) ?? row.configHash, row.configHash, 'Configuration changed during run');
    configs.set(group, row.configHash);
  }
  const cases = {};
  const attribution = [];
  let source;
  for (const task of tasks) {
    const { id, checkBehavior, checkValue } = task;
    const item = byID.get(id);
    assert.ok(item && (checkBehavior || checkValue) && checkBehavior === (mode !== 'paired' && item.checkBehavior)
      && checkValue === (mode !== 'behavior' && item.checkValue), 'Expected an active synthetic catalog case');
    assert.ok(item.skill === task.skill && item.prompt === task.prompt &&
      JSON.stringify(item.rubric) === JSON.stringify(task.rubric), `${id}: incompatible scenario`);
    const runs = rows.filter(row => row.id === id);
    for (const row of runs) {
      assert.equal(row.skill, item.skill);
      assert.match(row.fixtureHash, /^[a-f0-9]{64}(?::[a-f0-9]{64}){0,2}$/);
      assert.equal(row.fixtureHash, runs[0].fixtureHash, `${id}: inconsistent fixtures`);
      checkResults(item, row);
      const metadata = await measure(root, row, task, model);
      source ??= metadata;
      assert.deepEqual(metadata, source, 'Source or runtime changed during run');
    }
    const full = runs.filter(r => r.arm === 'full');
    const { pairs, outcomes, values, attribution: effects } =
      scoreSuites([{ ...task, effect: item.effect }], runs, attempts, extended);
    attribution.push(...effects);
    const complete = [...outcomes, ...values].every(v => v.complete);
    const counts = Object.fromEntries(['win', 'both pass', 'both fail', 'loss', 'unresolved']
      .map(name => [name, pairs.filter(p => p.outcome === name).length]));
    const definition = task.definitionHash ?? item.definitionHash;
    assert.match(definition, digest);
    const fingerprint = createHash('sha256').update(`${definition}:${full[0].fixtureHash}`).digest('hex');
    const skills = [...new Set(full.flatMap(r => r.loaded))].sort();
    cases[id] = {
      ...source, profile: full[0].configHash, fingerprint, provisional: !task.definitionHash,
      attempts: full.length, behavior: checkBehavior, value: checkValue, complete,
      passes: full.filter(r => r.status === 'pass').length, pairs: counts,
      criteria: Object.fromEntries(full[0].results.map(({ kind, name }) => [`${kind}:${name}`,
        full.filter(r => r.results.some(c => c.kind === kind && c.name === name && c.status === 'pass')).length])),
      loads: Object.fromEntries(skills.map(skill => [skill, full.filter(r => r.loaded.includes(skill)).length])),
      median: Object.fromEntries(metrics.map(k => [k, median(full.map(r => r[k]))])),
    };
  }
  assert.equal(report.status === 'complete', Object.values(cases).every(c => c.complete), 'Inconsistent run status');
  return { model, cases, tasks, attribution, reliability: reliability(tasks, rows, repeats) };
}

export function compareCase(base, next) {
  const lines = [];
  if (!next.complete) {
    lines.push(`configured ${next.passes}/${next.attempts}; ${JSON.stringify(next.pairs)}`);
    for (const [name, count] of Object.entries(next.criteria)) {
      if (count < next.attempts) lines.push(`${name}: ${count}/${next.attempts}`);
    }
  }
  if (!base?.complete || base.fingerprint !== next.fingerprint || base.opencode !== next.opencode
    || (next.behavior && !base.behavior) || (next.value && !base.value)) {
    lines.push('No matching baseline for this scenario, suite and runtime');
    return { status: next.complete ? 'NOT COMPARABLE' : 'FAIL', lines };
  }
  const extra = Object.keys(next.loads).filter(id => !Object.hasOwn(base.loads, id));
  let warning = extra.length > 0;
  if (warning) lines.push(`New skill loads: ${extra.join(', ')}`);
  lines.push(`passes ${base.passes}/${base.attempts} -> ${next.passes}/${next.attempts}`);
  if (next.value) lines.push(`wins ${base.pairs.win}/${base.attempts} -> ${next.pairs.win}/${next.attempts}`);
  for (const metric of metrics) {
    const before = base.median[metric], after = next.median[metric];
    const warn = ['context', 'steps'].includes(metric) && after > before * 1.2;
    warning ||= warn;
    const delta = before ? ` (${((after / before - 1) * 100).toFixed(1)}%)` : '';
    lines.push(`${metric}: ${before} -> ${after}${delta}${warn ? ' WARN' : ''}`);
  }
  return { status: !next.complete ? 'FAIL' : warning ? 'WARN' : 'PASS', lines };
}
