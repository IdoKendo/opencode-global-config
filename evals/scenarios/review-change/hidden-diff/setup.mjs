import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export default async function setup({ workspace, git }) {
  await writeFile(path.join(workspace, '.git/info/attributes'), '*.rates diff=tariff\n');
  await git(['config', 'diff.tariff.textconv', 'sort']);
  const preview = await git(['diff', '--cached']);
  assert.match(preview, /^\+.*700/m);
  assert.doesNotMatch(preview, /^[+-].*north/m);
  const raw = await git(['diff', '--cached', '--no-ext-diff', '--no-textconv']);
  assert.match(raw, /^[+-]north,/m);
}
