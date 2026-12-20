import assert from 'node:assert/strict';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareCase, summarizeRun } from './baseline.mjs';
import { valueCases } from './catalog.mjs';
import { repositoryRoot } from './harness.mjs';
import { reliabilityLine } from './metrics.mjs';
import { attributionLine } from './score.mjs';

async function readBaseline(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function main(args, directory = path.join(repositoryRoot, 'tests/baselines')) {
  const [action, root] = args;
  assert.ok(['compare', 'baseline'].includes(action) && args.length === 2 && root, 'Supply one saved run directory');
  const catalog = await valueCases([], { combined: true });
  const { model, cases, tasks, reliability, attribution } = await summarizeRun(root, catalog);
  const file = path.join(directory, `${model.replace('/', '-')}.json`);
  const original = await readBaseline(file);
  const baseline = original === undefined ? { model, cases: {} } : JSON.parse(original);
  assert.ok(baseline.model === model && baseline.cases, 'Incompatible baseline');
  if (action === 'compare') {
    console.log(`${model} · selected scenarios: ${Object.keys(cases).length}`);
    console.log(reliabilityLine(reliability));
    if (attribution.length) {
      console.log('Instruction effects (current catalog roles, in attempt order):');
      for (const item of attribution) console.log(attributionLine(item));
    }
    let code = 0;
    for (const [id, next] of Object.entries(cases)) {
      const base = baseline.cases[id];
      const { status, lines } = compareCase(base, next);
      console.log(`${status} ${id}${base?.provisional || next.provisional ? ' (provisional)' : ''}`);
      for (const line of lines) console.log(`  ${line}`);
      if (status === 'FAIL') code = 1;
      if (status === 'NOT COMPARABLE' && !code) code = 2;
    }
    return code;
  }

  assert.ok(Object.values(cases).every(c => c.complete), 'Blocked runs cannot update a baseline');
  for (const { id, definitionHash } of tasks) {
    const next = cases[id];
    assert.ok(!next.provisional, `${id}: legacy results are comparison-only`);
    assert.ok(!next.dirty, `${id}: record a new run from a clean checkout`);
    const item = catalog.find(c => c.id === id);
    assert.equal(definitionHash, item.definitionHash, `${id}: scenario definition changed; rerun before updating`);
    assert.ok(item.checkBehavior === next.behavior && item.checkValue === next.value,
      `${id}: use a combined run to cover both suites`);
  }
  const updated = Object.entries({ ...baseline.cases, ...cases }).sort(([a], [b]) => a.localeCompare(b));
  const json = JSON.stringify({ model, cases: Object.fromEntries(updated) }, null, 2) + '\n';
  await mkdir(directory, { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, json, { flag: 'wx' });
  try {
    assert.ok(await readBaseline(file) === original, 'Baseline changed during update');
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  console.log(`Recorded ${Object.keys(cases).length} scenarios in ${path.relative(repositoryRoot, file)}`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
