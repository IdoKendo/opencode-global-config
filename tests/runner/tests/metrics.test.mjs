import assert from 'node:assert/strict';
import test from 'node:test';
import { metrics } from '../metrics.mjs';

test('case and arm totals count each run and each judge call once', () => {
  const run = { id: 'a', arm: 'full', input: 7, cached: 0, output: 2, ms: 10 };
  const judge = { id: 'a', arm: 'judge', input: 9, cached: 5, output: 1, ms: 4 };
  const rows = [run, { ...run, arm: 'without' }, { ...run, id: 'b' }, run];
  assert.deepEqual(metrics(rows, [judge, judge]), [
    { id: 'a', arm: 'full', runs: 2, input: 14, cached: 0, output: 4, ms: 20 },
    { ...run, arm: 'without', runs: 1 },
    { id: 'a', arm: 'judge', runs: 2, input: 18, cached: 10, output: 2, ms: 8 },
    { ...run, id: 'b', runs: 1 },
    { id: 'Total', arm: 'all', runs: 6, input: 46, cached: 10, output: 10, ms: 48 },
  ]);
});

test('missing, invalid and overflowing values invalidate only the affected sums', () => {
  const run = { id: 'a', arm: 'full', input: Number.MAX_SAFE_INTEGER, cached: 1, output: 2, ms: 3 };
  const [full, partial, total] = metrics([run, { ...run, input: 0, cached: -1, output: 0.5 },
    { id: 'b', arm: 'full', input: 1, ms: '3' }]);
  assert.deepEqual(full, { ...run, runs: 2, cached: 'unknown', output: 'unknown', ms: 6 });
  assert.equal(partial.cached, 'unknown');
  assert.deepEqual(total, { id: 'Total', arm: 'all', runs: 3, input: 'unknown', cached: 'unknown',
    output: 'unknown', ms: 'unknown' });
});
