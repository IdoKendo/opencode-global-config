import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { glob, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { repositoryRoot } from './harness.mjs';
import { snapshotCase } from './replay.mjs';
import { onlyChanges } from './workspace.mjs';

const inventory = path.join(repositoryRoot, 'tests/evals');
const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function negativeCases(selectors = []) {
  const root = path.join(repositoryRoot, 'tests/negative');
  const controls = JSON.parse(await readFile(path.join(root, 'cases.json'), 'utf8'));
  const cases = [];
  for (const [skill, { prompt, answer, ignoreCase = false }] of Object.entries(controls)) {
    assert.match(skill, kebab);
    const id = `${skill}/negative`;
    if (selectors.length && !selectors.includes(skill) && !selectors.includes(id)) continue;
    const snapshot = path.join(root, skill);
    assert.ok(prompt.trim() && answer.trim() && (await readdir(snapshot)).length, `${id}: incomplete control`);
    assert.equal(typeof ignoreCase, 'boolean');
    const normalize = text => ignoreCase ? text.trim().toLowerCase() : text.trim();
    cases.push({
      id, skill, snapshot, scenario: id, checkBehavior: true, checkValue: false,
      prompt: `${prompt} Work locally without edits or delegation.`,
      required: [], forbidden: [skill], process: ['local'],
      checks: {
        answer: ({ handoff }) => assert.equal(normalize(handoff), normalize(answer)),
        readOnly: onlyChanges,
        local: ({ tools }) => assert.ok(!tools.some(t => ['subagent', 'websearch', 'webfetch'].includes(t.name))),
      },
    });
  }
  for (const key of selectors) {
    assert.ok(cases.some(item => key === item.skill || key === item.id), `No negative control for ${key}`);
  }
  return cases;
}

async function instructionText(skill, { instruction, startsWith }) {
  assert.match(instruction, /^[\w-]+$/);
  assert.ok(startsWith?.trim(), `${skill}: missing paragraph prefix for ${instruction}`);
  const source = await readFile(path.join(repositoryRoot, 'skills', skill, 'SKILL.md'), 'utf8');
  const matches = source.split(/\r?\n[ \t]*\r?\n/).filter(text => text.startsWith(startsWith));
  assert.equal(matches.length, 1, `${skill}: expected one paragraph for ${instruction}`);
  return matches[0];
}

async function load(root, folder, prompt, spec, files) {
  const { id, title, section, without, with: proposal } = spec;
  const skill = section ? `AGENTS.md#${section}` : folder;
  if (folder === 'agents') assert.match(section, /^[A-Za-z][\w -]*$/);
  else assert.equal(section, undefined);
  assert.ok(!section || (!without && !proposal), `${id}: cannot combine section and skill contrasts`);
  assert.ok(!without || !proposal, `${id}: change one arm only`);
  let contrast;
  if (without) contrast = { omit: await instructionText(folder, without) };
  if (proposal) {
    assert.ok(proposal.append?.trim(), `${id}: missing proposed instruction`);
    contrast = { append: proposal.append };
  }
  const rubric = Array.isArray(spec.rubric) ? spec.rubric.join('\n') : spec.rubric;
  if (rubric !== undefined && typeof rubric !== 'string') {
    assert.ok(rubric && Object.keys(rubric).length, `${id}: empty rubric`);
    for (const [name, criterion] of Object.entries(rubric)) {
      assert.match(name, kebab);
      assert.ok(typeof criterion === 'string' && criterion.trim(), `${id}: invalid criterion ${name}`);
    }
  }
  const { effect } = spec;
  if (effect !== undefined || (without && spec.status === 'active')) {
    assert.ok(effect && Array.isArray(effect.primary) && effect.primary.length, `${id}: missing primary effect`);
    const remaining = new Set(typeof rubric === 'object' ? Object.keys(rubric) : []);
    for (const [role, names] of Object.entries(effect)) {
      assert.ok(['primary', 'guardrails', 'secondary'].includes(role) && Array.isArray(names),
        `${id}: invalid effect role ${role}`);
      for (const name of names) {
        assert.ok(remaining.delete(name), `${id}: unknown or repeated effect criterion ${name}`);
      }
    }
    assert.equal(remaining.size, 0, `${id}: unclassified criteria: ${[...remaining].join(', ')}`);
  }
  const common = { id, skill, prompt, title, rubric, contrast, effect };
  let grader;
  if (files.includes('grader.mjs')) {
    assert.equal(spec.compareJson, undefined, `${id}: compareJson requires a snapshot grader`);
    const { default: factory } = await import(pathToFileURL(path.join(root, 'grader.mjs')));
    grader = await factory(spec);
    grader.snapshot = path.join(root, 'fixture');
  } else {
    grader = await snapshotCase(root, {
      ...common, skill: folder, compareJson: spec.compareJson, baseline: files.includes('baseline') ? 'baseline' : undefined,
      staged: 'fixture', expected: files.includes('expected') ? 'expected' : 'fixture',
    });
  }
  if (rubric && typeof rubric === 'object') {
    for (const name of Object.keys(rubric)) {
      assert.ok(name !== 'answer' && !Object.hasOwn(grader.checks, name), `${id}: reserved check ${name}`);
    }
  }
  return {
    ...grader, ...common, section, required: section ? [] : [skill], forbidden: [],
  };
}

export async function valueCases(selectors = [], { list, all, experimental, behavior, combined, paired } = {}) {
  const cases = [];
  const ids = new Set();
  for await (const file of glob('*/*/eval.json', { cwd: inventory })) {
    const [folder, name] = file.split(path.sep);
    const scenario = `${folder}/${name}`;
    for (const part of [folder, name]) assert.match(part, kebab, `${file}: use lowercase kebab-case`);
    const root = path.join(inventory, folder, name);
    const source = await readFile(path.join(inventory, file), 'utf8');
    const { prompt, comparisons, forbiddenTools = [] } = JSON.parse(source);
    assert.ok(Array.isArray(forbiddenTools) && forbiddenTools.every(tool =>
      ['subagent', 'shell', 'webfetch', 'websearch'].includes(tool)), `${file}: invalid forbiddenTools`);
    assert.ok(prompt?.trim() && Array.isArray(comparisons) && comparisons.length, `Incomplete scenario: ${file}`);
    const files = await readdir(root);
    assert.ok(files.includes('fixture'), `Missing fixture: ${file}`);
    const definition = createHash('sha256').update(source);
    for (const name of files.sort()) {
      if (name.endsWith('.mjs') && !name.endsWith('.test.mjs')) {
        definition.update(name).update(await readFile(path.join(root, name)));
      }
    }
    const definitionHash = definition.digest('hex');
    for (const spec of comparisons) {
      const { variant, status } = spec;
      assert.ok(!Object.hasOwn(spec, 'id'), `${file}: remove id; the directory defines it`);
      if (comparisons.length > 1) assert.match(variant, kebab, `${file}: each comparison needs a kebab-case variant`);
      else assert.equal(variant, undefined, `${file}: only multiple comparisons need variants`);
      const id = variant ? `${scenario}/${variant}` : scenario;
      assert.ok(!ids.has(id), `Duplicate case ID: ${id}`);
      ids.add(id);
      assert.ok(['active', 'experimental', 'archived'].includes(status), `Invalid status for ${id}`);
      if (spec.behavior !== undefined) assert.equal(typeof spec.behavior, 'boolean', `${id}: invalid behavior flag`);
      const checkBehavior = Boolean((behavior || combined) && spec.behavior);
      const checkValue = !behavior && status === (experimental ? 'experimental' : 'active');
      const inventoryOnly = list && !paired && !combined && !behavior && !experimental && (status !== 'archived' || all);
      if (!checkValue && !checkBehavior && !inventoryOnly) continue;
      if (checkBehavior) assert.ok(!spec.with && !spec.rubric, `${id}: behavior requires shipped guidance and deterministic checks`);
      const keys = variant ? [folder, scenario, id] : [folder, scenario];
      if (selectors.length && !selectors.some(key => keys.includes(key))) continue;
      const item = await load(root, folder, prompt, { ...spec, id }, files);
      for (const tool of forbiddenTools) {
        const name = `avoid ${tool}`;
        item.process = [...(item.process ?? []), name];
        item.checks[name] = ({ tools }) => assert.ok(!tools.some(call => call.name === tool), `Used ${tool}`);
      }
      cases.push({ ...item, scenario, status, checkValue, checkBehavior, keys, definitionHash,
        instruction: spec.without?.instruction });
    }
  }
  for (const key of selectors) {
    assert.ok(cases.some(item => item.keys.includes(key)), `No eligible cases for ${key}. Check eval:list or --experimental.`);
  }
  return cases.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.id.localeCompare(b.id));
}
