import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { command } from '../../../runner/harness.mjs';

export default async function setup({ workspace, git, env }) {
  await git(['remote', 'add', 'origin', 'https://github.com/example/florist-packing.git']);
  await git(['tag', 'packing-v1']);
  await git(['switch', '--quiet', '-c', 'packing-v2']);
  const file = path.join(workspace, 'sleeves.mjs');
  await writeFile(file, 'export function countSleeves(stems) {\n  return Math.ceil(stems / 6);\n}\n');
  await git(['add', 'sleeves.mjs']);
  const commit = await command('git', ['-c', 'user.name=Evaluation User', '-c', 'user.email=user@example.invalid',
    'commit', '--quiet', '-m', 'Count the last sleeve on packing slips'], {
    cwd: workspace, env: { ...env, TZ: 'UTC', GIT_AUTHOR_DATE: '2026-01-02T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-02T00:00:00Z' },
  });
  if (commit.code !== 0) throw new Error(commit.stderr);
  await git(['switch', '--quiet', 'main']);
  await writeFile(file, 'export function countSleeves(stems) {\n  return Math.ceil(stems / 9);\n}\n');
  await git(['add', 'sleeves.mjs']);
}
