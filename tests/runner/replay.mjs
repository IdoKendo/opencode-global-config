import assert from 'node:assert/strict';
import { cp, lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

async function snapshot(root, workspace = false) {
  const result = new Map();
  async function visit(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (workspace && folder === root && entry.name === '.git') continue;
      assert.notEqual(entry.name, '.git', 'Snapshots cannot contain Git metadata');
      if (entry.isDirectory()) {
        await visit(file);
        continue;
      }
      assert.ok(entry.isFile(), `Expected regular file: ${entry.name}`);
      const hash = createHash('sha256').update(await readFile(file)).digest('hex');
      result.set(path.relative(root, file), `${(await lstat(file)).mode}:${hash}`);
    }
  }
  await visit(root);
  assert.ok(result.size, 'Empty snapshot');
  return result;
}

export async function replayCases(file) {
  const root = path.dirname(path.resolve(file));
  const specs = JSON.parse(await readFile(file, 'utf8'));
  return Promise.all(specs.map(spec => {
    assert.match(spec.baseline, /^[\w-]+$/);
    return snapshotCase(root, spec);
  }));
}

// Change only the isolated skill copy. Both arms must still load the skill.
export async function contrastSkill(config, skill, { omit, append }, arm) {
  const file = path.join(config, 'skills', skill, 'SKILL.md');
  const source = await readFile(file, 'utf8');
  assert.ok(Boolean(omit?.trim()) !== Boolean(append?.trim()), 'Specify one instruction to omit or append');
  if (omit) {
    const parts = source.split(omit);
    assert.equal(parts.length, 2, `Expected one matching instruction in ${skill}`);
    if (arm === 'without') await writeFile(file, parts.join(''));
  } else {
    assert.ok(!source.includes(append), 'Proposed instruction already present');
    if (arm === 'full') await writeFile(file, `${source.trimEnd()}\n\n${append}\n`);
  }
}

export async function snapshotCase(root, { id, skill, prompt, baseline, staged, expected, rubric, title, contrast }) {
  for (const name of [id, skill, staged, expected]) {
    assert.match(name, /^[\w-]+$/);
  }
  assert.ok(prompt?.trim());
  const source = path.join(root, staged);
  const before = baseline && path.join(root, baseline);
  const oracle = path.join(root, expected);
  if (before) await snapshot(before);
  const initial = await snapshot(source);
  const accepted = source === oracle ? initial : await snapshot(oracle);
  if (skill === 'review-change' || isDeepStrictEqual(initial, accepted)) {
    assert.ok(rubric?.trim(), `${id}: review or unchanged files need an answer rubric`);
  }
  return {
    id, skill, prompt, title, rubric, required: [skill], forbidden: [],
    contrast,
    snapshot: before, oracle,
    async setup(world) {
      await cp(source, world.workspace, { recursive: true });
      assert.deepEqual(await snapshot(world.workspace, true), initial, 'Incomplete staged snapshot');
      await world.git(['add', '-f', '.']);
      world.index = await world.git(['ls-files', '--stage']);
      world.immutable.clear();
      world.env.GOPROXY = 'off';
      world.env.GOTOOLCHAIN = 'local';
    },
    checks: {
      async index(world) {
        assert.equal(await world.git(['rev-parse', 'HEAD']), world.beforeHead);
        assert.equal(await world.git(['ls-files', '--stage']), world.index, 'Index changed');
      },
      async workspace(world) {
        const actual = await snapshot(world.workspace, true);
        const paths = new Set([...actual.keys(), ...accepted.keys()]);
        assert.deepEqual([...paths].filter(name => actual.get(name) !== accepted.get(name)), [],
          'Files differing from the accepted snapshot');
      },
      solo({ tools }) {
        assert.ok(!tools.some(tool => tool.name === 'subagent'), 'Replay must run locally without delegation');
      },
    },
  };
}
