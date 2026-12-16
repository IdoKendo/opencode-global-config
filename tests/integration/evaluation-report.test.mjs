import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { valueCases } from '../runner/catalog.mjs';
import { compare } from '../runner/score.mjs';

for (const suite of ['behavior', 'value']) {
  test(`${suite} summary publishes known failed checks but never private evidence`, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'summary-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'run'));
    const behavior = suite === 'behavior';
    const model = 'openai/test';
    const cases = await valueCases([], { behavior });
    const rows = [];
    for (const { id } of cases) {
      for (const attempt of [1, 2, 3]) {
        for (const arm of behavior ? ['full'] : ['full', 'without']) {
          const status = arm === 'full' ? 'pass' : 'fail';
          rows.push({ id, attempt, arm, status, task: status, results: [{ kind: 'scope', name: 'protected files', status }] });
        }
      }
    }
    async function publish() {
      await writeFile(path.join(root, 'run/report.json'), JSON.stringify({
        mode: behavior ? 'behavior' : 'paired', model, status: 'complete', planned: rows.length,
        rows, pairs: behavior ? [] : compare(rows),
      }));
      return spawnSync(process.execPath, ['scripts/quality/skill-evaluation-report.mjs', root], {
        encoding: 'utf8', env: { ...process.env, AGENT_TEST_MODEL: model, AGENT_TEST_SUITE: suite, EVALUATION_OUTCOME: 'success' },
      });
    }
    const success = await publish();
    assert.equal(success.status, 0, success.stdout + success.stderr);
    const target = behavior ? 'agents/shift' : 'agents/catalog-sync';
    const name = behavior ? 'lead' : 'retry-budget';
    for (const row of rows.filter(row => row.id === target && row.attempt === 2)) {
      row.task = row.status = 'fail';
      row.results = [name, 'private-name'].map(check => ({
        name: check, kind: 'task', status: 'fail', reason: 'private-answer', evidence: 'private-evidence',
      }));
    }
    const failure = await publish();
    assert.equal(failure.status, 1);
    assert.ok(failure.stdout.includes(`\`${name}\``));
    if (!behavior) assert.match(failure.stdout, /both fail<br>full: `retry-budget`<br>control: `retry-budget`/);
    assert.doesNotMatch(failure.stdout + failure.stderr, /private-/);
  });
}
