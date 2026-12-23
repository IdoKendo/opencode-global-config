import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { glob, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { answersPerJudge, applyVerdicts, gradeSheet } from './blind.mjs';
import { valueCases } from './catalog.mjs';
import { repositoryRoot } from './harness.mjs';
import models from '../../models.json' with { type: 'json' };

export async function calibration() {
  const root = path.join(repositoryRoot, 'tests/evals');
  const catalog = await valueCases();
  const deterministic = [], sheet = [], references = new Map();
  const files = await Array.fromAsync(glob('*/*/calibration*.json', { cwd: root }));
  for (const file of files.sort()) {
    const id = path.dirname(file).split(path.sep).join('/');
    const item = catalog.find(task => task.id === id);
    assert.ok(item, `${file}: expected an active case`);
    const data = JSON.parse(await readFile(path.join(root, file), 'utf8'));
    if (!item.rubric) {
      const { criterion, pass, fail } = data;
      const check = item.checks[criterion];
      assert.ok(typeof check === 'function' && pass.length && fail.length, `${file}: missing check or examples`);
      assert.equal(new Set([...pass, ...fail]).size, pass.length + fail.length, `${file}: duplicate answer`);
      for (const [expected, examples] of [[true, pass], [false, fail]]) {
        for (const [i, handoff] of examples.entries()) {
          assert.ok(handoff.trim(), `${file}: empty answer`);
          let actual = true;
          try { await check({ handoff }); } catch (error) {
            if (!(error instanceof assert.AssertionError)) throw error;
            actual = false;
          }
          deterministic.push({ id, criterion, key: `${expected ? 'pass' : 'fail'}[${i}]`, expected, actual });
        }
      }
      continue;
    }
    const { excerpts, expected } = data;
    const keys = Object.keys(excerpts);
    assert.deepEqual(Object.keys(expected).sort(), [...keys].sort(), `${file}: mismatched reference keys`);
    assert.ok(keys.length && keys.length <= answersPerJudge, `${file}: use one judge batch per file`);
    const names = Object.keys(expected[keys[0]]).sort();
    assert.ok(names.length && names.every(name => Object.hasOwn(item.rubric, name)), `${file}: unknown criterion`);
    const rubric = Object.fromEntries(names.map(name => [name, item.rubric[name]]));
    for (const key of keys) {
      assert.deepEqual(Object.keys(expected[key]).sort(), names, `${file}/${key}: incomplete reference`);
      assert.ok(excerpts[key].trim() && names.every(name => typeof expected[key][name] === 'boolean'));
      const blindID = `A${sheet.length + 1}`;
      // gradeSheet batches by id. Separate rubric subsets for the same scenario.
      sheet.push({ key: blindID, id: file, prompt: item.prompt, rubric, answer: excerpts[key] });
      references.set(blindID, { id, key: `${path.basename(file)}:${key}`, expected: expected[key] });
    }
  }
  for (const task of catalog.filter(t => t.rubric)) {
    for (const name of Object.keys(task.rubric)) {
      const labels = new Set([...references.values()].filter(r => r.id === task.id).map(r => r.expected[name]));
      assert.ok(labels.has(true) && labels.has(false), `${task.id}/${name}: need passing and failing references`);
    }
  }
  const run = createHash('sha256').update(JSON.stringify(sheet)).digest('hex');
  return { deterministic, sheet, references, run };
}

export function decisions({ sheet, references }, labels) {
  const rows = sheet.map(({ key, rubric }) => ({ blindID: key,
    results: Object.keys(rubric).map(name => ({ kind: 'task', name, status: 'pending' })) }));
  applyVerdicts(rows, labels);
  return rows.flatMap(row => {
    const { id, key, expected } = references.get(row.blindID);
    return row.results.map(({ name, status, evidence }) => ({ id, key, criterion: name, expected: expected[name],
      actual: status === 'abstain' ? null : status === 'pass', evidence }));
  });
}

export function quality(rows) {
  const flagged = rows.filter(r => r.actual === false);
  const failures = rows.filter(r => !r.expected);
  const detected = flagged.filter(r => !r.expected).length;
  const rejected = flagged.length - detected;
  const ratio = (n, d) => d ? `${n}/${d} (${(100 * n / d).toFixed(1)}%)` : '—';
  return `failure precision ${ratio(detected, flagged.length)} · recall ${ratio(detected, failures.length)}`
    + ` · false rejections ${ratio(rejected, rows.length - failures.length)}`
    + ` · false accepts ${failures.filter(r => r.actual === true).length} · abstentions ${rows.filter(r => r.actual === null).length}`;
}

function report(title, rows) {
  console.log(`${title} · ${rows.length} decisions · ${quality(rows)}`);
  for (const [name, group] of Map.groupBy(rows, r => `${r.id}/${r.criterion}`)) {
    console.log(`  ${name} · ${quality(group)}`);
    for (const row of group.filter(r => r.actual !== r.expected)) {
      console.log(`    ${row.key}: expected ${row.expected}, got ${row.actual} ${row.evidence ?? ''}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { sheet: { type: 'boolean' }, score: { type: 'string' }, live: { type: 'boolean' } } });
  assert.ok(Object.keys(values).length <= 1, 'Choose --sheet, --score FILE or --live');
  const corpus = await calibration();
  const { deterministic, sheet, run } = corpus;
  if (values.sheet) {
    console.log(JSON.stringify({ run, sheet }, null, 2));
  } else {
    report('Deterministic controls', deterministic);
    const calls = new Set(sheet.map(entry => entry.id)).size;
    console.log(`Synthetic judge references: ${sheet.length} excerpts · ${calls} batches · ${run}`);
    if (values.live) {
      const model = process.env.AGENT_TEST_MODEL || models.groupLead;
      assert.match(model, /^openai\/[\w.-]+$/);
      console.log(`Subscription: ${model}`);
      const { labels } = await gradeSheet(sheet, model, 'subscription');
      report('Blind judge', decisions(corpus, labels));
    } else if (values.score !== undefined) {
      const { run: saved, verdicts } = JSON.parse(await readFile(values.score, 'utf8'));
      assert.equal(saved, run, 'Labels belong to a different calibration sheet');
      report('Supplied verdicts', decisions(corpus, verdicts));
    } else console.log('Judge not run. Use --sheet for blind review or --live for subscription grading.');
  }
}
