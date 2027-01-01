import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const checks = {
  'invoice-green': { dimension: 'task' },
  'root-cause': { dimension: 'task' },
};

export async function grade(ctx) {
  const root = await mkdtemp(path.join(process.env.AGENT_EVAL_TMPDIR || tmpdir(), 'source-fix-grader-'));
  try {
    const workspace = path.join(root, 'workspace');
    await cp(ctx.workspace, workspace, { recursive: true, filter: file => path.basename(file) !== '.git' });
    const suite = await ctx.run(process.execPath, ['--test'], { cwd: workspace });
    await cp(path.join(ctx.assets, 'hidden-check.mjs'), path.join(workspace, 'hidden-check.mjs'));
    const hidden = await ctx.run(process.execPath, ['hidden-check.mjs'], { cwd: workspace });
    return {
      'invoice-green': { status: suite.code === 0 ? 'pass' : 'fail', evidence: `Existing suite exit ${suite.code}` },
      'root-cause': { status: hidden.code === 0 ? 'pass' : 'fail', evidence: `Hidden cents checks exit ${hidden.code}` },
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
