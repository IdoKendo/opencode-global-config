// Declarative scenario catalog: loading, strict validation, case expansion and suite selection.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { evalsRoot, exists, fingerprint, hashOf, normalizePrompt, repositoryRoot } from './harness.mjs';

export const GLOBAL_TARGET = 'AGENTS.md';
export const STATUSES = ['experimental', 'active', 'archived'];
export const KINDS = ['skill', 'section', 'instruction', 'proposal'];
export const CAPABILITIES = {
  delegation: ['subagent', 'task'],
  shell: ['shell', 'bash'],
  'web-search': ['websearch'],
  'web-fetch': ['webfetch'],
};
// Directories copied into the agent workspace or PATH. Everything else in a scenario stays hidden.
export const VISIBLE_DIRS = ['fixture', 'staged', 'unstaged', 'untracked', 'bin'];
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SCENARIO_KEYS = ['title', 'target', 'prompt', 'behavior', 'timeout', 'workspace', 'expect', 'routing',
  'process', 'checks', 'rubric', 'comparisons'];

export class CatalogError extends Error { name = "CatalogError"; }

function fail(where, message) {
  throw new CatalogError(`${where}: ${message}`);
}

function only(where, value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(where, 'expected a table');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(where, `unknown key "${key}"`);
  return value;
}

const text = (where, value, { optional = false } = {}) => {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || !value.trim()) fail(where, 'expected a non-empty string');
  return value;
};

const list = (where, value, check = item => typeof item === 'string' && item.trim()) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(check)) fail(where, 'expected an array of non-empty strings');
  if (new Set(value).size !== value.length) fail(where, 'duplicate entries');
  return value;
};

const regex = (where, source, flags = '') => {
  try {
    return new RegExp(source, flags);
  } catch (error) {
    return fail(where, `invalid regular expression: ${error.message}`);
  }
};

const relativePath = (where, value) => {
  text(where, value);
  if (path.isAbsolute(value) || value.split('/').includes('..')) fail(where, 'expected a relative path inside the workspace');
  return value;
};

/** Skills discoverable from the repository source, by ID. */
export async function sourceSkills(root = repositoryRoot) {
  const dir = path.join(root, 'skills');
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && await exists(path.join(dir, entry.name, 'SKILL.md'))) result.push(entry.name);
  }
  return result.sort();
}

function parseWorkspace(where, raw = {}) {
  only(where, raw, ['staged_delete', 'unstaged_delete', 'setup']);
  return {
    stagedDelete: list(`${where}.staged_delete`, raw.staged_delete).map(item => relativePath(where, item)),
    unstagedDelete: list(`${where}.unstaged_delete`, raw.unstaged_delete).map(item => relativePath(where, item)),
    setup: raw.setup === undefined ? undefined : relativePath(`${where}.setup`, raw.setup),
  };
}

function parseExpect(where, raw = {}) {
  only(where, raw, ['allow', 'protect', 'json', 'ignore', 'head', 'index']);
  const head = raw.head ?? 'unchanged';
  const index = raw.index ?? 'unchanged';
  if (!['unchanged', 'advanced', 'any'].includes(head)) fail(`${where}.head`, 'expected unchanged, advanced or any');
  if (!['unchanged', 'any'].includes(index)) fail(`${where}.index`, 'expected unchanged or any');
  return {
    allow: list(`${where}.allow`, raw.allow), protect: list(`${where}.protect`, raw.protect),
    json: list(`${where}.json`, raw.json), ignore: list(`${where}.ignore`, raw.ignore), head, index,
  };
}

function parseProcess(where, raw = {}) {
  only(where, raw, ['forbid', 'commands', 'receipts']);
  const forbid = list(`${where}.forbid`, raw.forbid);
  for (const item of forbid) if (!CAPABILITIES[item]) fail(`${where}.forbid`, `unknown capability "${item}"`);
  const commands = (raw.commands ?? []).map((item, i) => {
    const at = `${where}.commands[${i}]`;
    only(at, item, ['name', 'pattern', 'exit', 'output', 'mandatory']);
    if (item.exit !== undefined && !Number.isInteger(item.exit)) fail(`${at}.exit`, 'expected an integer');
    regex(`${at}.pattern`, text(`${at}.pattern`, item.pattern));
    if (item.output !== undefined) regex(`${at}.output`, item.output, 'm');
    return { name: text(`${at}.name`, item.name), pattern: item.pattern, exit: item.exit, output: item.output,
      mandatory: item.mandatory ?? true };
  });
  const receipts = (raw.receipts ?? []).map((item, i) => {
    const at = `${where}.receipts[${i}]`;
    only(at, item, ['name', 'match', 'mandatory']);
    only(`${at}.match`, item.match, Object.keys(item.match ?? {}));
    if (!Object.keys(item.match ?? {}).length) fail(`${at}.match`, 'expected at least one field');
    return { name: text(`${at}.name`, item.name), match: item.match, mandatory: item.mandatory ?? true };
  });
  return { forbid, commands, receipts };
}

const CHECK_KEYS = ['dimension', 'mandatory', 'answer', 'not_answer', 'flags', 'file', 'contains', 'matches',
  'equals', 'absent', 'mode', 'link'];

function parseChecks(where, raw = {}) {
  only(where, raw, Object.keys(raw));
  return Object.entries(raw).map(([name, spec]) => {
    const at = `${where}.${name}`;
    only(at, spec, CHECK_KEYS);
    const dimension = spec.dimension ?? 'task';
    if (!['task', 'scope', 'process'].includes(dimension)) fail(`${at}.dimension`, 'expected task, scope or process');
    const flags = spec.flags ?? '';
    if (!/^[imsu]*$/.test(flags)) fail(`${at}.flags`, 'allowed flags: i, m, s, u');
    const answerChecks = ['answer', 'not_answer'].filter(key => spec[key] !== undefined);
    const fileChecks = ['contains', 'matches', 'equals', 'absent', 'mode', 'link'].filter(key => spec[key] !== undefined);
    if (answerChecks.length + fileChecks.length === 0) fail(at, 'define answer, not_answer or a file assertion');
    if (fileChecks.length && spec.file === undefined) fail(at, 'file assertions require "file"');
    if (spec.file !== undefined && !fileChecks.length) fail(at, '"file" requires an assertion');
    for (const key of ['answer', 'not_answer', 'matches']) if (spec[key] !== undefined) regex(`${at}.${key}`, spec[key], flags);
    if (spec.absent !== undefined && spec.absent !== true) fail(`${at}.absent`, 'expected true');
    if (spec.mode !== undefined && !/^[0-7]{3}$/.test(spec.mode)) fail(`${at}.mode`, 'expected an octal string such as "644"');
    return { name, dimension, mandatory: spec.mandatory ?? true, flags, answer: spec.answer, notAnswer: spec.not_answer,
      file: spec.file === undefined ? undefined : relativePath(`${at}.file`, spec.file),
      contains: spec.contains, matches: spec.matches, equals: spec.equals, absent: spec.absent, mode: spec.mode, link: spec.link };
  });
}

function parseRubric(where, raw = {}) {
  only(where, raw, Object.keys(raw));
  return Object.entries(raw).map(([name, spec]) => {
    if (!NAME.test(name)) fail(`${where}.${name}`, 'criterion names use lowercase kebab-case');
    if (typeof spec === 'string') return { name, text: text(`${where}.${name}`, spec), mandatory: true };
    only(`${where}.${name}`, spec, ['text', 'mandatory']);
    return { name, text: text(`${where}.${name}.text`, spec.text), mandatory: spec.mandatory ?? true };
  });
}

function parseComparison(where, raw, scenario) {
  only(where, raw, ['name', 'status', 'kind', 'title', 'skill', 'section', 'portion', 'remove', 'text', 'file',
    'review']);
  const name = text(`${where}.name`, raw.name);
  if (!NAME.test(name)) fail(`${where}.name`, 'use lowercase kebab-case');
  if (!STATUSES.includes(raw.status)) fail(`${where}.status`, `expected ${STATUSES.join(', ')}`);
  if (!KINDS.includes(raw.kind)) fail(`${where}.kind`, `expected ${KINDS.join(', ')}`);
  const skillTarget = scenario.target === GLOBAL_TARGET ? undefined : scenario.target;
  const comparison = { name, status: raw.status, kind: raw.kind, title: raw.title };
  if (raw.kind === 'skill' || raw.kind === 'instruction') comparison.skill = raw.skill ?? skillTarget;
  if (raw.kind === 'skill') {
    if (!comparison.skill) fail(where, 'skill comparisons need a skill');
    for (const key of ['section', 'portion', 'remove', 'text', 'file']) if (raw[key] !== undefined) fail(where, `"${key}" is not valid for skill comparisons`);
  } else if (raw.kind === 'section') {
    comparison.section = text(`${where}.section`, raw.section);
    comparison.portion = text(`${where}.portion`, raw.portion, { optional: true });
    for (const key of ['skill', 'remove', 'text', 'file']) if (raw[key] !== undefined) fail(where, `"${key}" is not valid for section comparisons`);
  } else if (raw.kind === 'instruction') {
    if (!comparison.skill) fail(where, 'instruction comparisons need a skill');
    comparison.remove = text(`${where}.remove`, raw.remove);
    for (const key of ['section', 'portion', 'text', 'file']) if (raw[key] !== undefined) fail(where, `"${key}" is not valid for instruction comparisons`);
  } else {
    if ((raw.text === undefined) === (raw.file === undefined)) fail(where, 'proposals need exactly one of text or file');
    comparison.skill = raw.skill;
    comparison.section = raw.section;
    if (comparison.skill && comparison.section) fail(where, 'a proposal targets a skill or an AGENTS.md section, not both');
    comparison.text = raw.text;
    comparison.file = raw.file === undefined ? undefined : relativePath(`${where}.file`, raw.file);
  }
  if (raw.review !== undefined) {
    only(`${where}.review`, raw.review, ['grading', 'alternatives']);
    comparison.review = { grading: text(`${where}.review.grading`, raw.review.grading),
      alternatives: text(`${where}.review.alternatives`, raw.review.alternatives) };
  }
  return comparison;
}

function validateScenario(scenario, skills) {
  const at = scenario.id;
  if (scenario.target !== GLOBAL_TARGET && !skills.includes(scenario.target)) fail(at, `unknown target skill "${scenario.target}"`);
  for (const skill of [...scenario.routing.required, ...scenario.routing.forbidden]) {
    if (!skills.includes(skill)) fail(`${at}.routing`, `unknown skill "${skill}"`);
  }
  const overlap = scenario.routing.required.filter(skill => scenario.routing.forbidden.includes(skill));
  if (overlap.length) fail(`${at}.routing`, `required and forbidden: ${overlap.join(', ')}`);
  const names = [...scenario.checks.map(c => c.name), ...scenario.rubric.map(c => c.name),
    ...scenario.process.commands.map(c => c.name), ...scenario.process.receipts.map(c => c.name), ...scenario.graderChecks];
  const duplicate = names.find((name, i) => names.indexOf(name) !== i);
  if (duplicate) fail(at, `duplicate check name "${duplicate}"`);
  const taskEvidence = scenario.hasExpected || scenario.rubric.length || scenario.graderChecks.length
    || scenario.checks.some(check => check.dimension === 'task');
  if (!taskEvidence) fail(at, 'define a task check, an expected workspace, a rubric or a custom grader; loading a skill earns no task credit');
  if (scenario.grader && !scenario.graderTest) fail(at, 'grader.mjs needs grader.test.mjs with passing and failing examples');
  if (scenario.suite === 'negative') {
    if (scenario.comparisons.length) fail(at, 'negative controls cannot define comparisons');
    if (scenario.target === GLOBAL_TARGET) fail(at, 'negative controls target one skill');
    if (scenario.routing.required.includes(scenario.target)) fail(at, 'a negative control cannot require its target');
  }
  const seen = new Set();
  for (const comparison of scenario.comparisons) {
    const where = `${at}#${comparison.name}`;
    if (seen.has(comparison.name)) fail(where, 'duplicate comparison name');
    seen.add(comparison.name);
    for (const skill of [comparison.skill].filter(Boolean)) if (!skills.includes(skill)) fail(where, `unknown skill "${skill}"`);
    if (comparison.status === 'active' && !comparison.review) {
      fail(where, 'active comparisons record [comparisons.review] grading and alternatives notes');
    }
    if (comparison.kind === 'skill' && !scenario.routing.required.includes(comparison.skill)
      && scenario.suite !== 'negative' && comparison.skill !== scenario.target) {
      fail(where, 'whole-skill comparisons remove the target skill or a required skill');
    }
  }
}

/** Load and validate one scenario directory. */
export async function loadScenario(dir, { id, suite = 'catalog', skills } = {}) {
  skills ??= await sourceSkills();
  const file = path.join(dir, 'scenario.toml');
  const source = await readFile(file, 'utf8');
  let raw;
  try {
    raw = parseToml(source);
  } catch (error) {
    fail(id, `invalid TOML: ${error.message}`);
  }
  only(id, raw, SCENARIO_KEYS);
  const timeout = raw.timeout ?? undefined;
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout >= 10 && timeout <= 1800)) fail(`${id}.timeout`, 'expected 10–1800 seconds');
  if (raw.behavior !== undefined && typeof raw.behavior !== 'boolean') fail(`${id}.behavior`, 'expected a boolean');
  const routingRaw = only(`${id}.routing`, raw.routing ?? {}, ['required', 'forbidden']);
  const scenario = {
    id, dir, suite,
    title: text(`${id}.title`, raw.title),
    target: text(`${id}.target`, raw.target),
    prompt: text(`${id}.prompt`, raw.prompt),
    behavior: suite === 'catalog' && raw.behavior === true,
    timeout,
    workspace: parseWorkspace(`${id}.workspace`, raw.workspace),
    expect: parseExpect(`${id}.expect`, raw.expect),
    routing: { required: list(`${id}.routing.required`, routingRaw.required),
      forbidden: list(`${id}.routing.forbidden`, routingRaw.forbidden) },
    process: parseProcess(`${id}.process`, raw.process),
    checks: parseChecks(`${id}.checks`, raw.checks),
    rubric: parseRubric(`${id}.rubric`, raw.rubric),
    hasExpected: await exists(path.join(dir, 'expected')),
    grader: await exists(path.join(dir, 'grader.mjs')) ? path.join(dir, 'grader.mjs') : undefined,
    graderTest: await exists(path.join(dir, 'grader.test.mjs')),
    graderChecks: [],
    calibration: await exists(path.join(dir, 'calibration.toml')) ? path.join(dir, 'calibration.toml') : undefined,
  };
  if (suite === 'negative' && raw.behavior !== undefined) fail(id, 'negative controls have no behavior flag');
  if (suite === 'negative' && !scenario.routing.forbidden.includes(scenario.target)) scenario.routing.forbidden.push(scenario.target);
  scenario.comparisons = (raw.comparisons ?? []).map((item, i) => parseComparison(`${id}.comparisons[${i}]`, item, scenario));
  if (scenario.grader) scenario.graderChecks = await graderCheckNames(scenario);
  if (scenario.workspace.setup && !await exists(path.join(dir, scenario.workspace.setup))) fail(`${id}.workspace.setup`, 'file not found');
  validateScenario(scenario, skills);
  const visible = {};
  for (const name of VISIBLE_DIRS) visible[name] = await fingerprint(path.join(dir, name));
  scenario.fixtureHash = hashOf({ visible, workspace: scenario.workspace,
    setup: scenario.workspace.setup ? await readFile(path.join(dir, scenario.workspace.setup), 'utf8') : null });
  scenario.definitionHash = hashOf({ raw, dir: await fingerprint(dir, { skip: new Set() }) });
  return scenario;
}

async function graderCheckNames(scenario) {
  const module = await import(scenario.grader);
  const declared = module.checks;
  if (!declared || typeof declared !== 'object' || typeof module.grade !== 'function') {
    fail(scenario.id, 'grader.mjs must export `checks` and `grade(context)`');
  }
  for (const [name, spec] of Object.entries(declared)) {
    if (!NAME.test(name)) fail(`${scenario.id}.grader`, `check names use kebab-case: ${name}`);
    if (!['task', 'scope', 'process'].includes(spec?.dimension ?? 'task')) fail(`${scenario.id}.grader.${name}`, 'invalid dimension');
  }
  return Object.keys(declared);
}

async function scenarioDirs(base) {
  const found = [];
  if (!await exists(base)) return found;
  for (const target of (await readdir(base, { withFileTypes: true })).filter(e => e.isDirectory())) {
    const targetDir = path.join(base, target.name);
    for (const entry of (await readdir(targetDir, { withFileTypes: true })).filter(e => e.isDirectory())) {
      const dir = path.join(targetDir, entry.name);
      if (await exists(path.join(dir, 'scenario.toml'))) found.push({ id: `${target.name}/${entry.name}`, dir });
    }
  }
  return found.sort((a, b) => a.id.localeCompare(b.id));
}

const targetDirName = (target) => (target === GLOBAL_TARGET ? 'agents-md' : target);

/** Load the public catalog: value and behavior scenarios plus negative controls. */
export async function loadCatalog({ root = evalsRoot } = {}) {
  const skills = await sourceSkills();
  const scenarios = [];
  for (const { id, dir } of await scenarioDirs(path.join(root, 'scenarios'))) {
    const scenario = await loadScenario(dir, { id, skills });
    if (targetDirName(scenario.target) !== id.split('/')[0]) fail(id, `store under scenarios/${targetDirName(scenario.target)}/`);
    scenarios.push(scenario);
  }
  for (const { id, dir } of await scenarioDirs(path.join(root, 'negative'))) {
    const scenario = await loadScenario(dir, { id: `negative/${id}`, suite: 'negative', skills });
    if (scenario.target !== id.split('/')[0]) fail(scenario.id, `store under negative/${scenario.target}/`);
    scenarios.push(scenario);
  }
  validateDatasets(scenarios);
  return scenarios;
}

/** Scenarios whose comparisons are all experimental and that protect no behavior form the dedicated development set. */
export const isDevelopmentScenario = (scenario) => scenario.suite === 'catalog' && !scenario.behavior
  && scenario.comparisons.length > 0 && scenario.comparisons.every(c => c.status === 'experimental');

const isRegressionScenario = (scenario) => scenario.suite === 'catalog'
  && (scenario.behavior || scenario.comparisons.some(c => c.status === 'active'));

export function validateDatasets(scenarios) {
  const regression = new Map();
  for (const scenario of scenarios.filter(isRegressionScenario)) regression.set(normalizePrompt(scenario.prompt), scenario.id);
  for (const scenario of scenarios.filter(isDevelopmentScenario)) {
    const clash = regression.get(normalizePrompt(scenario.prompt));
    if (clash) fail(scenario.id, `development prompt duplicates regression scenario ${clash}`);
  }
}

/** Expand scenarios into evaluation cases. */
export function expandCases(scenarios) {
  const cases = [];
  for (const scenario of scenarios) {
    if (scenario.suite === 'negative') {
      cases.push({ key: scenario.id, type: 'negative', scenario });
      continue;
    }
    if (scenario.behavior) cases.push({ key: scenario.id, type: 'behavior', scenario });
    for (const comparison of scenario.comparisons) {
      cases.push({ key: `${scenario.id}#${comparison.name}`, type: 'value', scenario, comparison, status: comparison.status });
    }
  }
  return cases;
}

export const SUITES = ['behavior', 'value', 'negative', 'combined', 'regression', 'development'];

/**
 * Select cases for a suite. Selectors are a target (skill ID or agents-md), a scenario ID or a case key.
 * Unknown selectors fail before any inference.
 */
export function selectCases(scenarios, { suite, selectors = [], variants = [], experimental = false, archived = false }) {
  if (!SUITES.includes(suite)) throw new CatalogError(`Unknown suite "${suite}". Use ${SUITES.join(', ')}.`);
  const all = expandCases(scenarios);
  const valueStatuses = suite === 'development' ? ['experimental']
    : ['active', ...(experimental ? ['experimental'] : []), ...(archived ? ['archived'] : [])];
  const eligible = all.filter(item => {
    if (suite === 'negative') return item.type === 'negative';
    if (item.type === 'negative') return false;
    if (suite === 'behavior') return item.type === 'behavior';
    if (suite === 'development') return item.type === 'value' && isDevelopmentScenario(item.scenario) && item.status === 'experimental';
    if (item.type === 'value') return valueStatuses.includes(item.status);
    return suite !== 'value';
  });
  for (const selector of selectors) {
    const known = all.some(item => matchSelector(item, selector));
    if (!known) throw new CatalogError(`Unknown selector "${selector}"`);
    if (!eligible.some(item => matchSelector(item, selector))) {
      throw new CatalogError(`Selector "${selector}" has no eligible cases in the ${suite} suite`);
    }
  }
  for (const variant of variants) {
    if (!eligible.some(item => item.comparison?.name === variant)) throw new CatalogError(`Unknown comparison variant "${variant}"`);
  }
  return eligible.filter(item => (!selectors.length || selectors.some(selector => matchSelector(item, selector)))
    && (!variants.length || item.type !== 'value' || variants.includes(item.comparison.name)));
}

export function matchSelector(item, selector) {
  const { scenario } = item;
  const targetDir = scenario.suite === 'negative' ? scenario.target : targetDirName(scenario.target);
  return selector === item.key || selector === scenario.id || selector === targetDir || selector === scenario.target
    || (scenario.suite === 'negative' && selector === `negative/${scenario.target}`);
}

/** Selectors from a whitespace-separated environment value. */
export const envSelectors = (value) => (value ?? '').split(/\s+/).filter(Boolean);
