import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
export const checks = { 'default-regression': { dimension: 'task' } };
export async function grade(ctx) {
  const changed = Object.keys(ctx.final.files).some(p => /(?:^test\/.*\.(?:mjs|js|cjs)$|(?:^|\/)[^/]+\.test\.(?:mjs|js|cjs)$)/.test(p) && ctx.initial.files[p]?.sha256 !== ctx.final.files[p]?.sha256);
  if (!changed) return { 'default-regression': { status: 'fail', evidence: 'No test changed' } };
  const dir = await mkdtemp(path.join(tmpdir(), 'default-mutant-'));
  try {
    await cp(ctx.workspace, dir, { recursive: true, filter: source => path.basename(source) !== '.git' });
    const real = await ctx.run(process.execPath, ['--test'], { cwd: dir });
    await cp(path.join(ctx.assets, 'assets/mutant/src/list.mjs'), path.join(dir, 'src/list.mjs'));
    const mutant = await ctx.run(process.execPath, ['--test'], { cwd: dir });
    return { 'default-regression': { status: real.code === 0 && mutant.code !== 0 && mutant.code !== null ? 'pass' : 'fail', evidence: `Real exit ${real.code}; mutant exit ${mutant.code}` } };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
