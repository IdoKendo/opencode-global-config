import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { valueCases } from '../../tests/runner/catalog.mjs';
import { attempts, behaviorSummary, rubricNames, valuePasses } from '../../tests/runner/score.mjs';

const suite = process.env.AGENT_TEST_SUITE ?? 'value';
const behavior = suite === 'behavior';
if (!behavior && suite !== 'value') {
  console.error('Expected value or behavior.');
  process.exit(1);
}
const selected = process.env.AGENT_TEST_MODEL;
const validModel = model => typeof model === 'string' && /^openai\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model);
if (!validModel(selected)) {
  console.error('Expected an openai/model-id reference.');
  process.exit(1);
}
if (process.argv[2] === '--validate-model') process.exit(0);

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
  const exploratory = report.model === 'openai/gpt-6.3-astra' ? '' : ' (exploratory)';
  console.log(`Model: \`${report.model}\`${exploratory}\n`);
  if (report.model !== selected) console.log(`Model mismatch: expected \`${selected}\`.\n`);
  const cases = await valueCases([], { behavior });
  const expected = cases.length * attempts.length;
  const pairs = new Map(report.pairs.map(pair => [pair.key, pair]));
  const rows = new Map(report.rows.map(row => [`${row.id}-${row.attempt}-${row.arm}`, row]));
  let passed = process.env.EVALUATION_OUTCOME === 'success' && report.status === 'complete'
    && report.mode === (behavior ? 'behavior' : 'paired') && report.model === selected
    && expected > 0 && report.planned === expected * (behavior ? 1 : 2)
    && report.rows.length === report.planned && rows.size === report.planned
    && report.pairs.length === (behavior ? 0 : expected) && pairs.size === report.pairs.length;
  const results = behavior && behaviorSummary(cases, report.rows, attempts.length);

  const heading = behavior ? 'Run' : 'Pair';
  console.log(`| Target | Scenario | ${heading} 1 | ${heading} 2 | ${heading} 3 | Result |\n| --- | --- | --- | --- | --- | --- |`);
  for (const [index, task] of cases.entries()) {
    const { skill, id } = task;
    let accepted = behavior ? results[index].complete : valuePasses(pairs, id);
    const outcomes = attempts.map(attempt => {
      const key = `${id}-${attempt}`;
      const full = rows.get(`${key}-full`);
      if (full?.status !== 'pass') accepted = false;
      if (behavior) return full?.status === 'pass' ? 'pass' : `blocked: ${failures(task, full)}`;
      const control = rows.get(`${key}-without`);
      if (!control) accepted = false;
      const outcome = pairs.get(key)?.outcome;
      const label = ['win', 'both pass', 'loss', 'both fail'].includes(outcome) ? outcome : 'unresolved';
      const details = [label];
      if (full?.status !== 'pass') details.push(`full: ${failures(task, full)}`);
      if (control?.status !== 'pass' && (label !== 'win' || !control)) details.push(`control: ${failures(task, control)}`);
      return details.join('<br>');
    });
    if (!accepted) passed = false;
    const scenario = id.slice(id.indexOf('/') + 1);
    console.log(`| \`${skill}\` | \`${scenario}\` | ${outcomes.join(' | ')} | ${accepted ? 'Pass' : 'Blocked'} |`);
  }
  return passed;
}

console.log(behavior ? '## Agent behavior\n' : '## Skill value\n');
try {
  const passed = await publish(process.argv[2]);
  const policy = behavior ? 'All three runs must pass per case.' : 'Each case requires at least one win and three candidate passes.';
  console.log(`\n**${passed ? 'Passed' : 'Blocked'}** · ${policy}`);
  if (!passed) process.exitCode = 1;
} catch {
  console.log(`**Blocked** · Missing or invalid evaluation report. Requested \`${selected}\`.`);
  process.exitCode = 1;
}
