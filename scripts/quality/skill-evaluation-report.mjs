import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { valueCases } from '../../tests/runner/catalog.mjs';
import { attemptNumbers, attributionLine, rubricNames, scoreSuites, tieExtensions } from '../../tests/runner/score.mjs';
import { ciSelectors, extraRuns, planRuns } from '../../tests/runner/plan.mjs';
import { metrics, reliability, reliabilityLine } from '../../tests/runner/metrics.mjs';
import models from '../../models.json' with { type: 'json' };

const suite = process.env.AGENT_TEST_SUITE ?? 'value';
if (!['behavior', 'value', 'combined'].includes(suite)) {
  console.error('Expected value, behavior or combined.');
  process.exit(1);
}
const selected = process.env.AGENT_TEST_MODEL || models.groupLead;
const validModel = model => typeof model === 'string' && /^openai\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model);
if (!validModel(selected)) {
  console.error('Expected an openai/model-id reference.');
  process.exit(1);
}
const attempts = attemptNumbers(process.env.AGENT_TEST_REPEATS);
const cases = await valueCases(ciSelectors(process.env.AGENT_TEST_CASES),
  { behavior: suite === 'behavior', combined: suite === 'combined' });
const jobs = planRuns(cases, attempts);
if (!jobs.length) throw new Error('No eligible cases');
if (process.argv[2] === '--validate') process.exit(0);

// Report data can contain model output. Only emit labels from the checked-in catalog.
function failures(task, row) {
  if (!row) return 'missing';
  const names = ['protected files', ...Object.keys(task.checks), ...rubricNames(task.rubric),
    ...task.required.map(skill => `load ${skill}`), `avoid ${task.skill}`];
  const failed = names.filter(name => row.results.some(check => check.name === name && check.status !== 'pass'));
  return failed.length ? failed.map(name => `\`${name}\``).join(', ') : 'unclassified';
}

async function publish(root) {
  const files = await Array.fromAsync(glob('*/report.json', { cwd: root }));
  if (files.length !== 1) throw new Error();
  const report = JSON.parse(await readFile(join(root, files[0]), 'utf8'));
  if (!validModel(report.model)) throw new Error();
  const exploratory = report.model === models.groupLead ? '' : ' (exploratory)';
  console.log(`Model: \`${report.model}\`${exploratory}\n`);
  if (report.model !== selected) console.log(`Model mismatch: expected \`${selected}\`.\n`);
  const rows = new Map(report.rows.map(row => [`${row.id}-${row.attempt}-${row.arm}`, row]));
  const extended = tieExtensions(cases, report.rows, attempts);
  jobs.push(...extraRuns(cases, extended));
  const expected = jobs.flatMap(({ scenario, arm, attempt }) => {
    const row = rows.get(`${scenario.id}-${attempt}-${arm}`);
    return row?.id === scenario.id && row.arm === arm && row.attempt === attempt ? [row] : [];
  });
  const { pairs, values, outcomes, headline, attribution } = scoreSuites(cases, expected, attempts, extended);
  console.log(`${headline}\n`);
  const initial = report.repeats === attempts.length ? reliability(cases, report.rows, attempts.length) : null;
  console.log(`${reliabilityLine(initial)}\n`);
  const byKey = new Map(pairs.map(pair => [pair.key, pair]));
  const passed = process.env.EVALUATION_OUTCOME === 'success' && report.status === 'complete'
    && report.mode === (suite === 'value' ? 'paired' : suite) && report.model === selected
    && report.planned === jobs.length && report.repeats === attempts.length
    && report.rows.length === jobs.length && expected.length === jobs.length
    && report.pairs.length === pairs.length && [...values, ...outcomes].every(item => item.complete);
  if (values.length) table('Skill value', values, false);
  if (outcomes.length) table('Agent behavior', outcomes, true);
  if (attribution.length) {
    console.log('### Instruction effects (in attempt order)\n');
    for (const item of attribution) console.log(`- ${attributionLine(item)}`);
    console.log();
  }

  function table(title, results, behavior) {
    console.log(`### ${title}\n\n| Target | Scenario | Attempts | Result |\n| --- | --- | --- | --- |`);
    for (const { id, complete } of results) {
      const task = cases.find(item => item.id === id);
      const required = extended.has(id) ? attemptNumbers(6) : attempts;
      const details = required.map(attempt => `${attempt}: ${describe(task, attempt, behavior)}`);
      const scenario = id.slice(id.indexOf('/') + 1);
      console.log(`| \`${task.skill}\` | \`${scenario}\` | ${details.join('<br>')} | ${complete ? 'Pass' : 'Blocked'} |`);
    }
    console.log();
  }

  function describe(task, attempt, behavior) {
    const key = `${task.id}-${attempt}`;
    const full = rows.get(`${key}-full`);
    if (behavior) return full?.status === 'pass' ? 'pass' : `blocked: ${failures(task, full)}`;
    const control = rows.get(`${key}-without`);
    const label = byKey.get(key)?.outcome ?? 'unresolved';
    const details = [label];
    if (full?.status !== 'pass') details.push(`full: ${failures(task, full)}`);
    if (control?.status !== 'pass' && label !== 'win') details.push(`control: ${failures(task, control)}`);
    return details.join('<br>');
  }

  const judges = (report.judges ?? []).filter(j => j.arm === 'judge' && cases.some(c => c.id === j.id && c.rubric));
  console.log('### Usage (parent steps, summed duration)\n');
  console.log('Per task pass: all attempts’ input plus cached reads and duration, excluding judges.\n');
  console.log('| Case | Profile | Runs | Input | Cached reads | Output | ms | Task passes | Context/pass | ms/pass |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const { id, arm, runs, input, cached, output, ms, successes, contextPerSuccess, msPerSuccess } of metrics(expected, judges)) {
    const counts = [runs, input, cached, output, ms].map(n => Number.isSafeInteger(n) && n >= 0 ? n : '—');
    console.log(`| \`${id}\` | ${arm} | ${counts.join(' | ')} | ${successes ?? '—'} | ${contextPerSuccess ?? '—'} | ${msPerSuccess ?? '—'} |`);
  }
  return passed;
}

console.log('## Agent evaluation\n');
try {
  const passed = await publish(process.argv[2]);
  const policy = 'All full-profile runs must pass. Each value case also requires at least one win.';
  console.log(`\n**${passed ? 'Passed' : 'Blocked'}** · ${policy}`);
  if (!passed) process.exitCode = 1;
} catch {
  console.log(`**Blocked** · Missing or invalid evaluation report. Requested \`${selected}\`.`);
  process.exitCode = 1;
}
