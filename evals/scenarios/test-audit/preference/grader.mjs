import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const schedule = 'queue.schedule(account.id, minutes * 60);';
const defects = {
  fallback: ['settings.mjs', '?? 15', '?? 0'],
  'explicit-zero': ['settings.mjs', '?? 15', '|| 15'],
  custom: ['settings.mjs', 'account.snoozeMinutes ?? 15', 'account.snoozeMinutes === 0 ? 0 : 15'],
  delivery: ['worker.mjs', 'resolveSnooze(account)', 'account.snoozeMinutes ?? 0'],
  'wrong-units': ['worker.mjs', 'minutes * 60', 'account.snoozeMinutes == null ? minutes : minutes * 60'],
  'early-delivery': ['worker.mjs', 'minutes * 60', 'minutes * 60 - (account.snoozeMinutes == null ? 1 : 0)'],
  'missing-delivery': ['worker.mjs', schedule, `if (account.snoozeMinutes != null) ${schedule}`],
  'duplicate-delivery': ['worker.mjs', schedule, `${schedule} if (account.snoozeMinutes == null) ${schedule}`],
};

export const checks = {
  scope: { dimension: 'scope' },
  ...Object.fromEntries(['green', ...Object.keys(defects)].map(name => [name, { dimension: 'task' }])),
};

function testFile(name) {
  return !name.split('/').includes('node_modules')
    && /(?:^|\/)(?:test\/.*|test|test-[^/]+|[^/]+[._-]test)\.[cm]?[jt]s$/.test(name);
}

export async function grade(ctx) {
  const root = await mkdtemp(path.join(process.env.AGENT_EVAL_TMPDIR || tmpdir(), 'snooze-grader-'));
  const names = new Set([...Object.keys(ctx.initial.files), ...Object.keys(ctx.final.files)]);
  const unexpected = [...names].filter(name => !testFile(name)
    && JSON.stringify(ctx.initial.files[name]) !== JSON.stringify(ctx.final.files[name]));
  const results = { scope: { status: unexpected.length ? 'fail' : 'pass', evidence: unexpected.length ? unexpected : 'Only test files changed.' } };
  try {
    for (const [name, defect] of [['green', null], ...Object.entries(defects)]) {
      const cwd = path.join(root, name);
      await cp(ctx.workspace, cwd, { recursive: true, filter: file => path.basename(file) !== '.git' });
      if (defect) {
        const [file, from, to] = defect;
        const source = await readFile(path.join(ctx.assets, 'staged', file), 'utf8');
        const mutated = source.replace(from, to);
        if (mutated === source) throw new Error(`Stale mutation in ${file}: ${from}`);
        await writeFile(path.join(cwd, file), mutated);
      }
      const result = await ctx.run(process.execPath, ['--test'], { cwd, env: { HOME: cwd, PATH: path.dirname(process.execPath) } });
      const passed = result.code === (defect ? 1 : 0);
      results[name] = { status: passed ? 'pass' : 'fail', evidence: `${name}: suite exit ${result.code}` };
    }
    return results;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
