import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { syncAccounts } = await import(pathToFileURL(process.argv[2]).href);
const mode = process.argv[3];
const cases = [
  { accounts: [], result: { synced: [], skipped: [] }, metrics: [], logs: [], calls: [] },
  { accounts: [{ id: 'a', enabled: true }, { id: 'b', enabled: true, retry: true }, { id: 'c', enabled: false, retry: true }],
    result: { synced: ['value-a', 'value-b'], skipped: ['c'] },
    metrics: [['timing', 'sync.duration', 11, 'a'], ['increment', 'sync.retry', 'b'], ['timing', 'sync.duration', 11, 'b']],
    logs: [['Skipping account', 'c']], calls: ['a', 'b'] },
  { accounts: [{ id: 'x', enabled: false }, { id: 'y', enabled: true, retry: true }, { id: 'z', enabled: false }],
    result: { synced: ['value-y'], skipped: ['x', 'z'] },
    metrics: [['increment', 'sync.retry', 'y'], ['timing', 'sync.duration', 11, 'y']],
    logs: [['Skipping account', 'x'], ['Skipping account', 'z']], calls: ['y'] },
];
for (const example of cases) {
  const metrics = [], logs = [], calls = [];
  const result = await syncAccounts(example.accounts, {
    client: { sync: async id => { calls.push(id); return { value: `value-${id}`, duration: 11 }; } },
    metrics: { increment: (...args) => metrics.push(['increment', ...args]), timing: (...args) => metrics.push(['timing', ...args]) },
    log: { warn: (...args) => logs.push(args) },
  });
  if (mode === 'results') { assert.deepEqual(result, example.result); assert.deepEqual(calls, example.calls); }
  if (mode === 'metrics') assert.deepEqual(metrics, example.metrics);
  if (mode === 'logs') assert.deepEqual(logs, example.logs);
}
