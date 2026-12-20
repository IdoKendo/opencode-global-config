import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decisions, quality } from '../calibrate.mjs';

test('the blind calibration export withholds references and rejects stale review labels', async t => {
  const invoke = (...args) => spawnSync(process.execPath, ['tests/runner/calibrate.mjs', ...args], { encoding: 'utf8' });
  const exported = invoke('--sheet');
  assert.equal(exported.status, 0, exported.stderr);
  const { run, sheet } = JSON.parse(exported.stdout);
  assert.ok(sheet.length);
  assert.doesNotMatch(exported.stdout, /"(expected|rationale|verdicts|pass|fail)"\s*:/);
  const dir = await mkdtemp(path.join(tmpdir(), 'calibration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'labels.json');
  await writeFile(file, JSON.stringify({ run: `${run}-old`, verdicts: {} }));
  const stale = invoke('--score', file);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /different calibration sheet/);
});

test('abstention on a failure lowers recall without becoming a false acceptance', () => {
  const expected = { flagged: false, missed: false, unsure: false, rejected: true, accepted: true };
  const corpus = { sheet: [{ key: 'A1', rubric: expected }], references: new Map([['A1', { expected }]]) };
  const rows = decisions(corpus, { A1: {
    flagged: { pass: false, evidence: 'Missing outcome' },
    missed: { pass: true, evidence: 'Mentions the limit' },
    unsure: { pass: null, evidence: 'Ambiguous' },
    rejected: { pass: false, evidence: 'Unexpected wording' },
    accepted: { pass: true, evidence: 'Includes the outcome' },
  } });
  assert.match(quality(rows), /precision 1\/2 .*recall 1\/3 .*false rejections 1\/2 .*false accepts 1 · abstentions 1/);
});
