import assert from 'node:assert/strict';
import { cp, glob, lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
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

export async function valueCases(ids = []) {
  const tests = fileURLToPath(new URL('../', import.meta.url));
  const cases = [];
  for await (const file of glob('features/*/*.value.json', { cwd: tests })) {
    const folder = path.basename(path.dirname(file));
    assert.match(folder, /^[\w-]+$/);
    const root = path.join(tests, 'fixtures', folder, path.basename(file, '.value.json'));
    const spec = JSON.parse(await readFile(path.join(tests, file), 'utf8'));
    const { id, given, when, then, check, section } = spec;
    if (ids.length && !ids.includes(id)) continue;
    if (folder === 'agents') {
      assert.match(section, /^[A-Za-z][\w -]*$/);
      assert.ok(check);
    } else assert.equal(section, undefined);
    const skill = section ? `AGENTS.md#${section}` : folder;
    assert.match(id, /^[\w-]+$/);
    assert.ok(when?.trim() && then?.trim(), `Incomplete value case: ${file}`);
    if (check) {
      assert.match(check, /^[a-z-]+\.\w+$/);
      const [module, name] = check.split('.');
      const factory = (await import(`./${module}.mjs`))[name];
      const scenario = await factory(spec);
      assert.ok(!given || typeof given === 'string', `Invalid context: ${file}`);
      cases.push({
        ...scenario, id, skill, section, required: section ? [] : [skill], forbidden: [],
        prompt: [given, when].filter(Boolean).join('\n\n'), title: `“${when}” → ${then}`,
      });
      continue;
    }
    assert.ok(given?.user && given.assistant, `Incomplete follow-up: ${file}`);
    const prompt = `Work locally without delegation.\nPrevious user: ${given.user}\n`
      + `Previous assistant: ${given.assistant}\n\nCurrent user: ${when}`;
    const [scenario] = await snapshots(root, [{
      id, skill, prompt, title: `“${when}” → ${then}`,
      baseline: 'before', staged: 'staged', expected: 'accepted',
    }]);
    cases.push(scenario);
  }
  return cases.sort((a, b) => a.id.localeCompare(b.id));
}

export async function replayCases(file) {
  return snapshots(path.dirname(path.resolve(file)), JSON.parse(await readFile(file, 'utf8')));
}

// Change only the isolated skill copy. Both arms must still load the skill.
async function contrastSkill(config, skill, { omit, append }, arm) {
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

function snapshots(root, specs) {
  return Promise.all(specs.map(async ({ id, skill, prompt, baseline, staged, expected, rubric, title, contrast }) => {
    for (const name of [id, skill, baseline, staged, expected]) {
      assert.match(name, /^[\w-]+$/);
    }
    assert.ok(prompt?.trim());
    const source = path.join(root, staged);
    const before = path.join(root, baseline);
    const oracle = path.join(root, expected);
    const [, initial, accepted] = await Promise.all([snapshot(before), snapshot(source), snapshot(oracle)]);
    if (skill === 'review-change' || isDeepStrictEqual(initial, accepted)) {
      assert.ok(rubric?.trim(), `${id}: review or unchanged files need an answer rubric`);
    }
    return {
      id, skill, prompt, title, rubric, required: [skill], forbidden: [],
      contrast: contrast && ((config, arm) => contrastSkill(config, skill, contrast, arm)),
      fixture: baseline, snapshot: before, oracle,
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
  }));
}
