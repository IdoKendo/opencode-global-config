import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CatalogError, expandCases, loadCatalog, loadScenario, selectCases, validateDatasets } from '../catalog.mjs';
import { buildPlan, judgeCalls, parseRepeats } from '../plan.mjs';
import { ProfileError, addProposal, effectiveGuidance, loadGuidance, profileSpec, removeInstruction, removeSection } from '../profile.mjs';

const AGENTS = `# Rules

Ask first.

## Boundaries

- Keep user work.
  Preserve it.
- Ask before dependencies.

## Style

Lead with the answer.
`;

test('section ablation removes one exact section or portion and preserves everything else', () => {
  assert.equal(removeSection(AGENTS, 'Boundaries'), '# Rules\n\nAsk first.\n\n## Style\n\nLead with the answer.\n');
  const portion = removeSection(AGENTS, 'Boundaries', '- Keep user work.\n  Preserve it.\n');
  assert.equal(portion, AGENTS.replace('- Keep user work.\n  Preserve it.\n', ''));
  assert.throws(() => removeSection(AGENTS, 'Missing'), ProfileError);
  assert.throws(() => removeSection(`${AGENTS}\n## Style\n\nAgain.\n`, 'Style'), /exactly one heading/);
  assert.throws(() => removeSection(AGENTS, 'Boundaries', 'nowhere'), /not found/);
  assert.throws(() => removeSection('## A\n\nx\nx\n', 'A', 'x'), /ambiguous/);
});

test('instruction ablation edits only the skill body; proposals append once', () => {
  const skill = '---\nname: s\ndescription: Use x.\n---\n\n# S\n\n- Step one.\n- Step two.\n';
  assert.equal(removeInstruction(skill, '- Step two.\n', 's'), '---\nname: s\ndescription: Use x.\n---\n\n# S\n\n- Step one.\n');
  assert.throws(() => removeInstruction(skill, 'Use x.', 's'), /not found/, 'frontmatter is not an instruction target');
  assert.match(addProposal(AGENTS, 'New rule.', { section: 'Boundaries' }), /- Ask before dependencies.\n\nNew rule.\n\n## Style/);
  assert.throws(() => addProposal(AGENTS, 'Lead with the answer.'), /already part/);
});

test('profile specs share the configured profile and give each comparison a distinct control', () => {
  const scenario = { id: 'x/y' };
  assert.equal(profileSpec(scenario, null, 'configured').id, 'configured');
  assert.equal(profileSpec(scenario, { kind: 'skill', skill: 'a', name: 'n' }, 'configured').id, 'configured');
  assert.equal(profileSpec(scenario, { kind: 'skill', skill: 'a', name: 'n' }, 'control').id, 'without-skill:a');
  assert.equal(profileSpec(scenario, { kind: 'proposal', name: 'p' }, 'control').id, 'configured');
  assert.equal(profileSpec(scenario, { kind: 'proposal', name: 'p' }, 'configured').id, 'proposal:x/y#p');
});

test('effective guidance removes a whole skill and rejects no-op comparisons', async () => {
  const guidance = await loadGuidance();
  const skill = guidance.skills[0];
  const scenario = { id: 't/s', dir: '.' };
  const without = await effectiveGuidance(guidance, profileSpec(scenario, { kind: 'skill', skill, name: 'n' }, 'control'));
  assert.ok(!without.skills.includes(skill));
  assert.ok(![...without.files.keys()].some(name => name.startsWith(`skills/${skill}/`)));
  assert.equal(without.files.get('AGENTS.md'), guidance.files.get('AGENTS.md'), 'unrelated guidance stays identical');
  await assert.rejects(effectiveGuidance(guidance, profileSpec(scenario, { kind: 'section', section: 'Nope', name: 'n' }, 'control')), ProfileError);
});

async function scenarioDir(t, toml, files = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'scenario.toml'), toml);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  return root;
}

const BASE = `title = "T"\ntarget = "review-change"\nprompt = "Review it."\n[checks.found]\nanswer = "bug"\n`;

test('scenario validation rejects ambiguous, incomplete or unsafe definitions', async t => {
  const load = async (toml, files) => loadScenario(await scenarioDir(t, toml, files), { id: 'review-change/x' });
  assert.ok(await load(BASE));
  await assert.rejects(load(`${BASE}unknown = 1\n`), /unknown key/);
  await assert.rejects(load('title = "T"\ntarget = "review-change"\nprompt = "p"\n[routing]\nrequired = ["review-change"]\n'), /task check/);
  await assert.rejects(load(`${BASE}[routing]\nrequired = ["nope"]\n`), /unknown skill/);
  await assert.rejects(load(`${BASE}[[comparisons]]\nname = "a"\nstatus = "active"\nkind = "skill"\n`), /review/);
  await assert.rejects(load(`${BASE}[[comparisons]]\nname = "a"\nstatus = "experimental"\nkind = "skill"\n[[comparisons]]\nname = "a"\nstatus = "experimental"\nkind = "skill"\n`), /duplicate comparison/);
  await assert.rejects(load(`${BASE}[checks.bad]\nanswer = "(?i)x"\n`), /invalid regular expression/);
  await assert.rejects(load(`${BASE}[checks.path]\nfile = "../x"\nabsent = true\n`), /relative path/);
  await assert.rejects(load(BASE, { 'grader.mjs': 'export const checks = {}; export async function grade() { return {}; }' }), /grader.test.mjs/);
  await assert.rejects(load(`${BASE}[[comparisons]]\nname = "a"\nstatus = "experimental"\nkind = "skill"\n[comparisons.effects]\nprimary = ["x"]\n`), /unknown key/);
});

test('development prompts cannot duplicate regression prompts', () => {
  const scenario = (id, prompt, behavior, status) => ({ id, prompt, suite: 'catalog', behavior, comparisons: [{ status }] });
  assert.throws(() => validateDatasets([scenario('a/x', 'Fix  the bug!', true, 'experimental'), scenario('a/y', 'fix the bug', false, 'experimental')]), CatalogError);
  assert.doesNotThrow(() => validateDatasets([scenario('a/x', 'One', true, 'experimental'), scenario('a/y', 'Two', false, 'experimental')]));
});

test('the public catalog plans deduplicated, alternating executions', async () => {
  const scenarios = await loadCatalog();
  const cases = selectCases(scenarios, { suite: 'combined', experimental: true });
  const plan = buildPlan(cases, [1, 2, 3]);
  const keys = plan.executions.map(e => e.key);
  assert.equal(new Set(keys).size, keys.length, 'each execution is planned once');
  const behaviorAndValue = cases.filter(c => c.type === 'behavior').map(c => c.scenario.id)
    .filter(id => cases.some(c => c.type === 'value' && c.scenario.id === id && c.comparison.kind !== 'proposal'));
  for (const id of behaviorAndValue) {
    assert.equal(plan.executions.filter(e => e.scenario.id === id && e.profileId === 'configured').length, 3, `${id} shares configured runs`);
  }
  for (const id of new Set(plan.pairs.map(p => p.case.split('#')[0]))) {
    const order = (attempt) => plan.executions.filter(e => e.scenario.id === id && e.attempt === attempt).map(e => e.label);
    assert.equal(order(1)[0], 'configured');
    if (order(2).includes('control')) assert.equal(order(2)[0], 'control', `${id} alternates order`);
  }
  assert.ok(judgeCalls(plan.executions) > 0);
  assert.equal(parseRepeats(undefined), 3);
  for (const bad of ['0', '21', '2.5', 'x']) assert.throws(() => parseRepeats(bad), /1 to 20/);
  assert.throws(() => selectCases(scenarios, { suite: 'value', selectors: ['no-such-skill'] }), /Unknown selector/);
  assert.throws(() => selectCases(scenarios, { suite: 'combined', variants: ['nope'] }), /Unknown comparison variant/);
  assert.equal(selectCases(scenarios, { suite: 'value' }).length, expandCases(scenarios).filter(c => c.status === 'active').length);
  const negatives = selectCases(scenarios, { suite: 'negative' });
  assert.ok(negatives.every(c => c.scenario.routing.forbidden.includes(c.scenario.target)));
});

test('coverage counts active value per model-invoked skill and AGENTS.md section', async () => {
  const { coverage } = await import('../validate.mjs');
  const skill = (manual) => Buffer.from(`---\nname: s\ndescription: d\n${manual ? 'disable-model-invocation: true\n' : ''}---\n\nBody.\n`);
  const guidance = { skills: ['auto', 'other', 'manual'], files: new Map([
    ['skills/auto/SKILL.md', skill(false)], ['skills/other/SKILL.md', skill(false)], ['skills/manual/SKILL.md', skill(true)],
    ['AGENTS.md', Buffer.from('# Rules\n\n## Boundaries\n\nx\n\n## Style\n\ny\n')]]) };
  const scenario = (target, comparisons) => ({ target, comparisons });
  const result = coverage([
    scenario('auto', [{ kind: 'skill', skill: 'auto', status: 'active' }]),
    scenario('other', [{ kind: 'skill', skill: 'other', status: 'experimental' }]),
    scenario('agents-md', [{ kind: 'section', section: 'Style', status: 'active' }]),
  ], guidance);
  assert.deepEqual(result.skills, [{ id: 'auto', covered: true }, { id: 'other', covered: false }]);
  assert.deepEqual(result.manualSkills, ['manual'], 'user-invoked skills are reported separately, not as gaps');
  assert.deepEqual(result.sections, [{ title: 'Boundaries', covered: false }, { title: 'Style', covered: true }]);
});
