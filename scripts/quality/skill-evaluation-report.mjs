import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { valueCases } from '../../tests/runner/catalog.mjs';

const selected = process.env.AGENT_TEST_MODEL;
const validModel = model => typeof model === 'string' && /^openai\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model);
if (!validModel(selected)) {
  console.error('Expected an openai/model-id reference.');
  process.exit(1);
}
if (process.argv[2] === '--validate-model') process.exit(0);

// Only publish identifiers from the checked-in inventory and fixed outcome labels.
async function publish(root) {
  const files = await Array.fromAsync(glob('*/report.json', { cwd: root }));
  if (files.length !== 1) throw new Error();
  const report = JSON.parse(await readFile(join(root, files[0]), 'utf8'));
  if (!validModel(report.model)) throw new Error();
  const exploratory = report.model === 'openai/gpt-6.3-astra' ? '' : ' (exploratory)';
  console.log(`Model: \`${report.model}\`${exploratory}\n`);
  if (report.model !== selected) console.log(`Model mismatch: expected \`${selected}\`.\n`);
  const cases = await valueCases();
  const expected = cases.length * 3;
  const pairs = new Map(report.pairs.map(pair => [pair.key, pair]));
  let passed = process.env.EVALUATION_OUTCOME === 'success' && report.status === 'complete'
    && report.mode === 'paired' && report.model === selected
    && expected > 0 && report.planned === expected * 2 && report.rows.length === report.planned
    && report.pairs.length === expected && pairs.size === expected;

  console.log('| Target | Case | Pair 1 | Pair 2 | Pair 3 |\n| --- | --- | --- | --- | --- |');
  for (const { skill, id } of cases) {
    const outcomes = [1, 2, 3].map(attempt => {
      const pair = pairs.get(`${id}-${attempt}`);
      if (!pair) return 'missing';
      if (pair.outcome === 'win') return pair.candidate === 'pass' ? 'win' : 'candidate failed';
      return ['loss', 'both pass', 'both fail'].includes(pair.outcome) ? pair.outcome : 'unresolved';
    });
    if (outcomes.some(outcome => outcome !== 'win')) passed = false;
    console.log(`| \`${skill}\` | \`${id}\` | ${outcomes.join(' | ')} |`);
  }
  return passed;
}

console.log('## Skill value\n');
try {
  const passed = await publish(process.argv[2]);
  console.log(`\n**${passed ? 'Passed' : 'Blocked'}** · Three wins required per case.`);
  if (!passed) process.exitCode = 1;
} catch {
  console.log(`**Blocked** · Missing or invalid evaluation report. Requested \`${selected}\`.`);
  process.exitCode = 1;
}
