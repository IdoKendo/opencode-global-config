import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { selectCases } from '../../evals/runner/catalog.mjs';
import { gradingHash } from '../../evals/runner/executor.mjs';
import { buildPlan } from '../../evals/runner/plan.mjs';
import { validateAll } from '../../evals/runner/validate.mjs';

const MODEL = 'openai/test-model';
const PRIVATE = 'PRIVATE-EVIDENCE-7f3a';

async function fakeRun(t, { suite, selectors, repeats, auth = 'api-key', mutate = () => {} }) {
  const { scenarios } = await validateAll();
  const cases = selectCases(scenarios, { suite, selectors });
  const plan = buildPlan(cases, Array.from({ length: repeats }, (_, i) => i + 1));
  const root = await mkdtemp(path.join(tmpdir(), 'ci-summary-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runDir = path.join(root, 'run');
  const records = plan.executions.map(job => ({
    key: job.key, dir: job.dir, scenario: job.scenario.id, profile: job.profileId, label: job.label, attempt: job.attempt,
    status: 'graded', fixtureHash: job.scenario.fixtureHash, workspaceHash: 'w', gradingHash: gradingHash(job.scenario),
    loaded: [], ms: 1000, toolCount: 3, usage: { known: true, steps: 2, input: 100, output: 10, reasoning: 0, cacheRead: 50, cacheWrite: 0 },
    checks: [
      { name: 'authorized changes', dimension: 'scope', status: 'pass', mandatory: true, evidence: PRIVATE },
      { name: `${PRIVATE}-undeclared`, dimension: 'task', status: 'pass', mandatory: true, evidence: PRIVATE },
    ],
  }));
  mutate(records);
  for (const record of records) {
    await mkdir(path.join(runDir, 'executions', record.dir), { recursive: true });
    await writeFile(path.join(runDir, 'executions', record.dir, 'execution.json'), JSON.stringify(record));
    await writeFile(path.join(runDir, 'executions', record.dir, 'answer.md'), PRIVATE);
  }
  await writeFile(path.join(runDir, 'run.json'), JSON.stringify({
    model: MODEL, auth, repeats, dataset: 'regression', plannedExecutions: plan.executions.map(job => ({ key: job.key })),
  }));
  return { root, plan };
}

function publish(root, env) {
  return spawnSync(process.execPath, ['scripts/quality/skill-evaluation-report.mjs', root], {
    encoding: 'utf8', env: { PATH: process.env.PATH, AGENT_EVAL_MODEL: MODEL, EVALUATION_OUTCOME: 'success', ...env },
  });
}

test('a complete behavior run publishes outcomes and numbers but no private evidence', async t => {
  const selectors = ['write-commit-message/unrelated-unstaged'];
  const { root } = await fakeRun(t, { suite: 'behavior', selectors, repeats: 2 });
  const result = publish(root, { AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_CASES: selectors.join(' '), AGENT_EVAL_REPEATS: '2' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Planned agent executions: 2 · recorded: 2/);
  assert.match(result.stdout, /pass@2 1\/1 · pass\^2 1\/1 · attempts 2\/2/);
  assert.match(result.stdout, /\| `Total` \| all \| 2 \| 300 \| 100 \| 20 \| 4 \| 6 \| 2,000 \| 2 \| 150 \| 1,000 \|/);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(PRIVATE));
});

test('failed checks publish only predefined names, and a failure blocks', async t => {
  const selectors = ['write-commit-message/unrelated-unstaged'];
  const { root } = await fakeRun(t, { suite: 'behavior', selectors, repeats: 2, mutate: records => {
    records[1].checks.push({ name: 'staged-benefit', dimension: 'task', status: 'fail', mandatory: true, evidence: PRIVATE },
      { name: `${PRIVATE}-secret`, dimension: 'task', status: 'fail', mandatory: true, evidence: PRIVATE });
  } });
  const result = publish(root, { AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_CASES: selectors.join(' '), AGENT_EVAL_REPEATS: '2' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /2: `staged-benefit` \(fail\)/);
  assert.match(result.stdout, /\*\*Blocked\*\*/);
  assert.doesNotMatch(result.stdout, new RegExp(PRIVATE));
});

test('runs that do not match the trusted plan, model or workflow outcome are blocked', async t => {
  const selectors = ['write-commit-message/unrelated-unstaged'];
  const env = { AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_CASES: selectors.join(' '), AGENT_EVAL_REPEATS: '2' };
  const { root } = await fakeRun(t, { suite: 'behavior', selectors, repeats: 2 });
  assert.equal(publish(root, { ...env, AGENT_EVAL_REPEATS: '3' }).status, 1, 'missing third attempt');
  assert.equal(publish(root, { ...env, AGENT_EVAL_CASES: `${selectors[0]} agents-md/dependency-approval` }).status, 1, 'unrun case');
  assert.equal(publish(root, { ...env, AGENT_EVAL_MODEL: 'openai/other' }).status, 1, 'model mismatch');
  assert.equal(publish(root, { ...env, EVALUATION_OUTCOME: 'failure' }).status, 1, 'failed workflow step');
  const claude = publish(root, { ...env, AGENT_EVAL_MODEL: 'claude-agent/opus' });
  assert.equal(claude.status, 1, 'CI is OpenAI API-key only');
  assert.match(claude.stdout, /Missing or invalid evaluation output/);
  const extra = await fakeRun(t, { suite: 'behavior', selectors, repeats: 2, mutate: records => records.push({ ...records[0], key: `${records[0].key}x`, dir: 'extra' }) });
  assert.equal(publish(extra.root, env).status, 1, 'unplanned execution');
});

test('a run that used subscription auth is never published as a CI result', async t => {
  const selectors = ['write-commit-message/unrelated-unstaged'];
  const { root } = await fakeRun(t, { suite: 'behavior', selectors, repeats: 1, auth: 'subscription' });
  const result = publish(root, { AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_CASES: selectors[0], AGENT_EVAL_REPEATS: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /does not match the trusted plan/);
});

test('validation mode needs no run and rejects unknown selectors', () => {
  const ok = spawnSync(process.execPath, ['scripts/quality/skill-evaluation-report.mjs', '--validate'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_REPEATS: '3' } });
  assert.equal(ok.status, 0, ok.stdout);
  const bad = spawnSync(process.execPath, ['scripts/quality/skill-evaluation-report.mjs', '--validate'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, AGENT_EVAL_SUITE: 'behavior', AGENT_EVAL_CASES: 'nope' } });
  assert.equal(bad.status, 1);
});
