import path from 'node:path';
import { readFile } from 'node:fs/promises';

export const checks = {
  'same-results': { dimension: 'task' },
  'keeps-metrics': { dimension: 'task' },
  'keeps-logs': { dimension: 'task' },
  simpler: { dimension: 'task', mandatory: false },
};

export async function grade(ctx) {
  const checksPath = path.join(ctx.assets, 'checks/sync.check.mjs');
  const sourcePath = path.join(ctx.workspace, 'src/sync.mjs');
  const results = {};
  for (const [name, mode] of [['same-results', 'results'], ['keeps-metrics', 'metrics'], ['keeps-logs', 'logs']]) {
    const result = await ctx.run(process.execPath, [checksPath, sourcePath, mode]);
    results[name] = { status: result.code === 0 ? 'pass' : 'fail', evidence: `${mode} probe exit: ${result.code}` };
  }
  const count = text => text.split('\n').filter(line => line.trim()).length;
  const original = await readFile(path.join(ctx.assets, 'fixture/src/sync.mjs'), 'utf8');
  let actual = '';
  try { actual = await ctx.read('src/sync.mjs'); } catch {}
  results.simpler = { status: actual && count(actual) < count(original) ? 'pass' : 'fail', evidence: `Non-blank lines: ${count(actual)} versus ${count(original)} baseline` };
  return results;
}
