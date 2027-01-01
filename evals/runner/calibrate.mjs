// Grader calibration against labeled reference answers. Results stay separate from agent performance.
import { readFile } from 'node:fs/promises';
import { parse as parseToml } from 'smol-toml';
import { CatalogError } from './catalog.mjs';

export const EXAMPLE_KINDS = ['correct', 'incorrect', 'alternative', 'subtle'];
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function loadCalibration(scenario) {
  const where = `${scenario.id}/calibration.toml`;
  const fail = (message) => { throw new CatalogError(`${where}: ${message}`); };
  let raw;
  try {
    raw = parseToml(await readFile(scenario.calibration, 'utf8'));
  } catch (error) {
    fail(`invalid TOML: ${error.message}`);
  }
  if (Object.keys(raw).some(key => key !== 'examples') || !Array.isArray(raw.examples) || !raw.examples.length) {
    fail('expected [[examples]] only');
  }
  const criteria = new Set(scenario.rubric.map(item => item.name));
  const ids = new Set();
  const examples = raw.examples.map((example, i) => {
    const at = `examples[${i}]`;
    for (const key of Object.keys(example)) if (!['id', 'kind', 'answer', 'verdicts'].includes(key)) fail(`${at}: unknown key "${key}"`);
    if (!NAME.test(example.id ?? '')) fail(`${at}.id: use lowercase kebab-case`);
    if (ids.has(example.id)) fail(`${at}.id: duplicate`);
    ids.add(example.id);
    if (!EXAMPLE_KINDS.includes(example.kind)) fail(`${at}.kind: expected ${EXAMPLE_KINDS.join(', ')}`);
    if (typeof example.answer !== 'string' || !example.answer.trim()) fail(`${at}.answer: expected text`);
    const verdicts = example.verdicts ?? {};
    if (!Object.keys(verdicts).length) fail(`${at}.verdicts: expected at least one reference verdict`);
    for (const [name, verdict] of Object.entries(verdicts)) {
      if (!criteria.has(name)) fail(`${at}.verdicts: "${name}" is not a rubric criterion`);
      if (!['pass', 'fail'].includes(verdict)) fail(`${at}.verdicts.${name}: expected pass or fail`);
    }
    const values = Object.values(verdicts);
    if (['correct', 'alternative'].includes(example.kind) && values.includes('fail')) fail(`${at}: ${example.kind} examples pass every listed criterion`);
    if (['incorrect', 'subtle'].includes(example.kind) && !values.includes('fail')) fail(`${at}: ${example.kind} examples fail at least one criterion`);
    return { id: example.id, kind: example.kind, answer: example.answer, verdicts };
  });
  for (const name of criteria) {
    const labels = examples.map(example => example.verdicts[name]).filter(Boolean);
    if (!labels.includes('pass') || !labels.includes('fail')) fail(`"${name}" needs at least one passing and one failing example`);
  }
  return { scenario, examples };
}

/**
 * Compare grader verdicts with reference verdicts.
 * observed: Map key `${exampleId}:${criterion}` → 'pass' | 'fail' | 'abstain' | undefined (missing).
 */
export function calibrationMetrics(examples, observed) {
  const rows = [];
  for (const example of examples) {
    for (const [criterion, reference] of Object.entries(example.verdicts)) {
      const verdict = observed.get(`${example.id}:${criterion}`) ?? 'missing';
      rows.push({ example: example.id, kind: example.kind, criterion, reference, verdict });
    }
  }
  const flags = rows.filter(row => row.verdict === 'fail');
  const failures = rows.filter(row => row.reference === 'fail');
  const ratio = (numerator, denominator) => ({ numerator, denominator, value: denominator ? numerator / denominator : null });
  const disagreements = rows.filter(row => row.verdict !== row.reference);
  return {
    judged: rows.length,
    precision: ratio(flags.filter(row => row.reference === 'fail').length, flags.length),
    recall: ratio(failures.filter(row => row.verdict === 'fail').length, failures.length),
    falseRejections: rows.filter(row => row.reference === 'pass' && row.verdict === 'fail').length,
    falseAccepts: rows.filter(row => row.reference === 'fail' && row.verdict === 'pass').length,
    abstentions: rows.filter(row => row.verdict === 'abstain' || row.verdict === 'missing').length,
    disagreements,
    passed: rows.length > 0 && disagreements.length === 0,
  };
}

export const formatRatio = ({ numerator, denominator, value }) => (value === null
  ? `n/a (0/${denominator}, empty denominator)` : `${(100 * value).toFixed(1)}% (${numerator}/${denominator})`);
