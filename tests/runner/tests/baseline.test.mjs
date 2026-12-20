import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compareCase } from '../baseline.mjs';
import { valueCases } from '../catalog.mjs';
import { main } from '../compare.mjs';

test('only complete synthetic evidence can replace a baseline; comparison is read-only', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'baseline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = path.join(root, 'baselines');
  const file = path.join(output, 'openai-synthetic.json');
  const [item] = await valueCases(['agents/dependency-approval'], { combined: true });
  const { id, skill, prompt, definitionHash, checkValue, checkBehavior } = item;
  const task = { id, skill, prompt, definitionHash, checkValue, checkBehavior };
  const report = { model: 'openai/synthetic', mode: 'combined', status: 'complete',
    repeats: 3, planned: 3, tasks: [task], rows: [] };
  const save = () => writeFile(path.join(root, 'report.json'), JSON.stringify(report));
  for (const [i, [input, cached]] of [[10, 90], [25, 10], [16, 80]].entries()) {
    const dir = `${id.replaceAll('/', '--')}-${i + 1}-full`;
    const artifact = path.join(root, dir);
    await mkdir(artifact);
    await writeFile(path.join(artifact, 'metadata.json'), JSON.stringify({
      scenario: id, model: report.model, prompt, setupRevision: 'f'.repeat(40), setupDirty: false,
      setupRoot: '/private/sentinel', opencodeVersion: 'opencode v2.5.0',
    }));
    await writeFile(path.join(artifact, 'trace.jsonl'), [
      { type: 'text', part: { text: 'sentinel answer' } },
      { type: 'step_finish', part: { tokens: { input, output: 10, cache: { read: cached } } } },
    ].map(event => JSON.stringify(event)).join('\n'));
    const results = [{ kind: 'scope', name: 'protected files', status: 'pass' },
      ...Object.keys(item.checks).map(name => ({ name, status: 'pass', evidence: 'sentinel evidence',
        kind: item.process.includes(name) ? 'process' : 'task' }))];
    report.rows.push({ id, skill, dir, arm: 'full', attempt: i + 1, input, cached, output: 10,
      ms: 100, calls: 0, loaded: [], configHash: 'a'.repeat(64), fixtureHash: 'b'.repeat(64),
      task: 'pass', status: 'pass', results });
  }
  await save();
  const record = () => main(['baseline', root], output);
  const compare = () => main(['compare', root], output);
  assert.equal(await compare(), 2);
  await record();
  const original = await readFile(file, 'utf8');
  assert.ok(!original.includes('sentinel') && !original.includes(prompt));
  assert.equal(JSON.parse(original).cases[id].median.context, 96);
  assert.equal(await compare(), 0);
  task.definitionHash = 'e'.repeat(64);
  await save();
  assert.equal(await compare(), 2);
  await assert.rejects(record, /scenario definition changed/);
  task.definitionHash = definitionHash;
  await save();
  for (const { dir } of report.rows) {
    const metadata = path.join(root, dir, 'metadata.json');
    const source = JSON.parse(await readFile(metadata, 'utf8'));
    await writeFile(metadata, JSON.stringify({ ...source, setupDirty: true }));
  }
  assert.equal(await compare(), 0);
  await assert.rejects(record, /clean checkout/);
  assert.equal(await readFile(file, 'utf8'), original);
  report.status = 'blocked';
  const row = report.rows[0];
  row.status = row.task = row.results[1].status = 'fail';
  await save();
  assert.equal(await compare(), 1);
  await assert.rejects(record, /Blocked/);
  report.rows.pop();
  await save();
  await assert.rejects(record, /Incomplete/);
  report.tasks[0].id = 'private-replay';
  report.planned = report.repeats = 2;
  for (const run of report.rows) run.id = 'private-replay';
  await save();
  await assert.rejects(record, /synthetic/);
  assert.equal(await readFile(file, 'utf8'), original);
});

test('context and step growth are advisory above 20%, and new skill loads are visible', () => {
  const base = { complete: true, median: { context: 100, steps: 5 }, loads: {} };
  const compare = (context, steps, loads = {}) =>
    compareCase(base, { ...base, median: { context, steps }, loads }).status;
  assert.equal(compare(120, 6), 'PASS');
  assert.equal(compare(121, 6), 'WARN');
  assert.equal(compare(120, 7), 'WARN');
  assert.equal(compare(100, 5, { workmux: 1 }), 'WARN');
});
