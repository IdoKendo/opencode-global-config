import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
export default async function({workspace,git,env}) {
  await git(['checkout','-b','release-notes']);
  // The branch holds the release note that the prompt describes, so the pull request has a real diff.
  await mkdir(path.join(workspace,'docs'),{recursive:true});
  await writeFile(path.join(workspace,'docs','release-notes.md'),'# Release notes\n\n- Faster startup when the cache is cold.\n');
  await git(['add','docs/release-notes.md']);
  const result = spawnSync('git',['commit','-m','docs: prepare release note'],{cwd:workspace,env:{...env,GIT_AUTHOR_DATE:'2026-01-02T00:00:00Z',GIT_COMMITTER_DATE:'2026-01-02T00:00:00Z'}});
  if (result.status !== 0) throw new Error(result.stderr.toString());
  const remote = path.join(workspace,'.git','remote.git');
  await git(['init','--bare',remote]);
  await git(['remote','add','origin',remote]);
  await git(['push','origin','main']);
}
