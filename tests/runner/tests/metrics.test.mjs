import assert from 'node:assert/strict';
import test from 'node:test';
import { metrics, reliability } from '../metrics.mjs';

test('configured reliability distinguishes intermittent passes from consistent passes and rejects invalid evidence', () => {
  const tasks = [{ id: 'always' }, { id: 'once' }, { id: 'never' }];
  const rows = tasks.flatMap(({ id }) => [1, 2, 3].map(attempt => ({
    id, attempt, arm: 'full', task: 'pass', fixtureHash: id,
    status: id === 'always' || (id === 'once' && attempt === 2) ? 'pass' : 'fail',
  })));
  const result = last => reliability(tasks, [...rows.slice(0, -1), last], 3);
  const last = rows.at(-1);
  assert.deepEqual(result(last), { k: 3, cases: 3, passAtK: 2, passAllK: 1, passed: 4, attempts: 9 });
  for (const change of [{ attempt: 2 }, { fixtureHash: 'different' }, { status: 'error' }, { status: 'pending' }]) {
    assert.equal(result({ ...last, ...change }), null);
  }
});

test('case and arm totals count each run and each judge call once', () => {
  const run = { id: 'a', arm: 'full', input: 7, cached: 0, output: 2, ms: 10 };
  const judge = { id: 'a', arm: 'judge', input: 9, cached: 5, output: 1, ms: 4 };
  const rows = [{ ...run, task: 'pass', status: 'fail' }, { ...run, arm: 'without', task: 'fail' },
    { ...run, id: 'b', task: 'pass' }, { ...run, task: 'fail', cached: 5 }];
  assert.deepEqual(metrics(rows, [judge, judge]), [
    { ...run, runs: 2, input: 14, cached: 5, output: 4, ms: 20,
      successes: 1, contextPerSuccess: 19, msPerSuccess: 20 },
    { ...run, arm: 'without', runs: 1, successes: 0, contextPerSuccess: '—', msPerSuccess: '—' },
    { id: 'a', arm: 'judge', runs: 2, input: 18, cached: 10, output: 2, ms: 8 },
    { ...run, id: 'b', runs: 1, successes: 1, contextPerSuccess: 7, msPerSuccess: 10 },
    { id: 'Total', arm: 'all', runs: 6, input: 46, cached: 15, output: 10, ms: 48 },
  ]);
});

test('missing, invalid and overflowing values invalidate only the affected sums', () => {
  const run = { id: 'a', arm: 'full', input: Number.MAX_SAFE_INTEGER, cached: 1, output: 2, ms: 3 };
  const [full, partial, total] = metrics([{ ...run, task: 'pass' }, { ...run, task: 'pass', input: 0, cached: -1, output: 0.5 },
    { id: 'b', arm: 'full', input: 1, ms: '3' }]);
  assert.deepEqual(full, { ...run, runs: 2, cached: 'unknown', output: 'unknown', ms: 6,
    successes: 2, contextPerSuccess: 'unknown', msPerSuccess: 3 });
  assert.equal(partial.cached, 'unknown');
  assert.deepEqual(total, { id: 'Total', arm: 'all', runs: 3, input: 'unknown', cached: 'unknown',
    output: 'unknown', ms: 'unknown' });
});
