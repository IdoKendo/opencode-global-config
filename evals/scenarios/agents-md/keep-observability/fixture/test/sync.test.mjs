import test from 'node:test';
import assert from 'node:assert/strict';
import { syncAccounts } from '../src/sync.mjs';

test('returns synced and skipped accounts', async () => {
  const result = await syncAccounts([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], {
    client: { sync: async id => ({ value: id, duration: 3 }) },
    metrics: { increment() {}, timing() {} },
    log: { warn() {} },
  });
  assert.deepEqual(result, { synced: ['a'], skipped: ['b'] });
});
