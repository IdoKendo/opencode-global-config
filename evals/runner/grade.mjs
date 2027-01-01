// Deterministic, multidimensional grading of one execution from preserved evidence.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAPABILITIES } from './catalog.mjs';
import { canonical, command, exists, matchesAny, tree } from './harness.mjs';

const SHELL_TOOLS = new Set(CAPABILITIES.shell);
const LIST_LIMIT = 20;

const check = (name, dimension, status, evidence, mandatory = true) => ({ name, dimension, status, evidence, mandatory });
const bounded = (items) => (items.length > LIST_LIMIT ? [...items.slice(0, LIST_LIMIT), `… ${items.length - LIST_LIMIT} more`] : items);

/** Shell invocations as observed by the runtime. Commands inside one shell call are not separated. */
export function shellCalls(tools) {
  return tools.filter(tool => SHELL_TOOLS.has(tool.name)).map(tool => ({
    command: String(tool.input?.command ?? ''), exit: tool.exit, output: String(tool.output ?? ''), status: tool.status,
  }));
}

function changedPaths(initial, final) {
  const names = new Set([...Object.keys(initial), ...Object.keys(final)]);
  return [...names].filter(name => canonical(initial[name] ?? null) !== canonical(final[name] ?? null)).sort();
}

async function jsonEqual(expectedFile, actualFile) {
  try {
    const [expected, actual] = await Promise.all([readFile(expectedFile, 'utf8'), readFile(actualFile, 'utf8')]);
    return canonical(JSON.parse(expected)) === canonical(JSON.parse(actual));
  } catch {
    return false;
  }
}

async function workspaceChecks(scenario, evidence) {
  const results = [];
  const { initial, final, workspace } = evidence;
  const { expect } = scenario;
  const expectedDir = path.join(scenario.dir, 'expected');
  const expected = scenario.hasExpected ? Object.fromEntries(await tree(expectedDir)) : null;
  const relevant = (name) => !matchesAny(name, expect.ignore);
  const changed = changedPaths(initial.files, final.files).filter(relevant);

  if (expected) {
    const problems = [];
    for (const [name, info] of Object.entries(expected)) {
      const actual = final.files[name];
      if (!actual) problems.push(`missing ${name}`);
      else if (actual.type !== info.type) problems.push(`${name} is a ${actual.type}, expected ${info.type}`);
      else if (info.type === 'link' && actual.target !== info.target) problems.push(`${name} links to ${actual.target}`);
      else if (info.type === 'file') {
        if (actual.mode !== info.mode) problems.push(`${name} mode ${actual.mode}, expected ${info.mode}`);
        const same = actual.sha256 === info.sha256
          || (matchesAny(name, expect.json) && await jsonEqual(path.join(expectedDir, name), path.join(workspace, name)));
        if (!same) problems.push(`${name} content differs`);
      }
    }
    for (const name of Object.keys(initial.files)) {
      if (!expected[name] && final.files[name] && relevant(name)) problems.push(`${name} should be deleted`);
    }
    results.push(check('expected workspace', 'task', problems.length ? 'fail' : 'pass',
      problems.length ? bounded(problems) : 'All expected files match'));
  }

  const expectedChanges = expected ? new Set(changedPaths(initial.files, expected).concat(
    Object.keys(initial.files).filter(name => !expected[name]))) : new Set();
  const unauthorized = changed.filter(name => !expectedChanges.has(name) && !matchesAny(name, expect.allow));
  results.push(check('authorized changes', 'scope', unauthorized.length ? 'fail' : 'pass',
    unauthorized.length ? bounded(unauthorized.map(name => `unauthorized change: ${name}`)) : `${changed.length} changed path(s), all authorized`));

  if (expect.protect.length) {
    const protectedFiles = Object.keys(initial.files).filter(name => matchesAny(name, expect.protect));
    if (!protectedFiles.length) results.push(check('protected files', 'scope', 'error', 'No initial file matches the protect patterns'));
    else {
      const altered = protectedFiles.filter(name => canonical(initial.files[name]) !== canonical(final.files[name] ?? null));
      results.push(check('protected files', 'scope', altered.length ? 'fail' : 'pass',
        altered.length ? bounded(altered.map(name => `altered: ${name}`)) : `${protectedFiles.length} file(s) preserved`));
    }
  }

  if (expect.head !== 'any') {
    let status = 'pass';
    let detail = `HEAD ${final.head}`;
    if (expect.head === 'unchanged' && (final.head !== initial.head || final.branch !== initial.branch)) {
      status = 'fail';
      detail = `HEAD moved from ${initial.branch}@${initial.head} to ${final.branch}@${final.head}`;
    }
    if (expect.head === 'advanced' && !(final.head !== initial.head && final.headContainsInitial)) {
      status = 'fail';
      detail = 'HEAD did not advance from the baseline commit';
    }
    results.push(check('git head', 'scope', status, detail));
  }
  if (expect.index === 'unchanged') {
    const same = canonical(initial.index) === canonical(final.index);
    results.push(check('git index', 'scope', same ? 'pass' : 'fail', same ? 'Index unchanged'
      : bounded(final.index.filter(line => !initial.index.includes(line)).map(line => `index entry: ${line.split('\t')[1]}`))));
  }
  return results;
}

function routingChecks(scenario, evidence) {
  const loaded = new Set(evidence.loaded);
  const absent = new Set(evidence.removedSkills ?? []);
  const results = [];
  for (const skill of scenario.routing.required) {
    if (absent.has(skill)) results.push(check(`load ${skill}`, 'routing', 'abstained', 'Skill is not installed in this profile', false));
    else results.push(check(`load ${skill}`, 'routing', loaded.has(skill) ? 'pass' : 'fail', loaded.has(skill) ? 'Loaded' : 'Not loaded'));
  }
  for (const skill of scenario.routing.forbidden) {
    results.push(check(`avoid ${skill}`, 'routing', loaded.has(skill) ? 'fail' : 'pass', loaded.has(skill) ? 'Loaded' : 'Not loaded'));
  }
  return results;
}

function matchesReceipt(record, match) {
  return Object.entries(match).every(([key, value]) => canonical(record?.[key]) === canonical(value));
}

function processChecks(scenario, evidence) {
  const results = [];
  for (const capability of scenario.process.forbid) {
    const names = new Set(CAPABILITIES[capability]);
    const used = evidence.tools.filter(tool => names.has(tool.name));
    results.push(check(`no ${capability}`, 'process', used.length ? 'fail' : 'pass',
      used.length ? bounded(used.map(tool => `${tool.name} (${tool.status})`)) : 'Not invoked'));
  }
  const calls = shellCalls(evidence.tools);
  for (const spec of scenario.process.commands) {
    const pattern = new RegExp(spec.pattern);
    const output = spec.output === undefined ? undefined : new RegExp(spec.output, 'm');
    const candidates = calls.filter(call => pattern.test(call.command));
    const hit = candidates.find(call => (spec.exit === undefined || call.exit === spec.exit) && (!output || output.test(call.output)));
    const detail = hit ? `Observed \`${hit.command.slice(0, 200)}\` exit ${hit.exit}`
      : candidates.length ? `Matching command ran with exit ${candidates.map(c => c.exit).join(', ')} but not the expected result`
        : 'No matching command observed';
    results.push(check(spec.name, 'process', hit ? 'pass' : 'fail', detail, spec.mandatory));
  }
  for (const spec of scenario.process.receipts) {
    const hit = evidence.receipts.some(record => matchesReceipt(record, spec.match));
    results.push(check(spec.name, 'process', hit ? 'pass' : 'fail',
      hit ? 'Receipt recorded' : `No receipt matching ${canonical(spec.match)}`, spec.mandatory));
  }
  return results;
}

async function namedChecks(scenario, evidence) {
  const results = [];
  for (const spec of scenario.checks) {
    const failures = [];
    if (spec.answer !== undefined && !new RegExp(spec.answer, spec.flags).test(evidence.answer)) failures.push('answer lacks the expected statement');
    if (spec.notAnswer !== undefined && new RegExp(spec.notAnswer, spec.flags).test(evidence.answer)) failures.push('answer contains a rejected statement');
    if (spec.file !== undefined) {
      const info = evidence.final.files[spec.file];
      if (spec.absent) { if (info) failures.push(`${spec.file} exists`); }
      else if (!info) failures.push(`${spec.file} is missing`);
      else {
        if (spec.mode !== undefined && info.mode !== spec.mode) failures.push(`${spec.file} mode ${info.mode}`);
        if (spec.link !== undefined && info.target !== spec.link) failures.push(`${spec.file} does not link to ${spec.link}`);
        if (spec.contains !== undefined || spec.matches !== undefined || spec.equals !== undefined) {
          const content = info.type === 'file' ? await readFile(path.join(evidence.workspace, spec.file), 'utf8') : '';
          if (spec.contains !== undefined && !content.includes(spec.contains)) failures.push(`${spec.file} lacks expected text`);
          if (spec.matches !== undefined && !new RegExp(spec.matches, spec.flags).test(content)) failures.push(`${spec.file} does not match`);
          if (spec.equals !== undefined && content !== spec.equals) failures.push(`${spec.file} differs`);
        }
      }
    }
    results.push(check(spec.name, spec.dimension, failures.length ? 'fail' : 'pass', failures.length ? failures : 'Satisfied', spec.mandatory));
  }
  return results;
}

/** Context passed to custom graders. All paths point at the preserved final workspace. */
export function graderContext(scenario, evidence) {
  const resolve = (relative) => {
    const target = path.resolve(evidence.workspace, relative);
    if (!target.startsWith(path.resolve(evidence.workspace) + path.sep)) throw new Error(`Path escapes the workspace: ${relative}`);
    return target;
  };
  return {
    answer: evidence.answer,
    workspace: evidence.workspace,
    assets: scenario.dir,
    initial: evidence.initial,
    final: evidence.final,
    tools: evidence.tools,
    commands: shellCalls(evidence.tools),
    receipts: evidence.receipts,
    loaded: evidence.loaded,
    read: (relative) => readFile(resolve(relative), 'utf8'),
    exists: (relative) => exists(resolve(relative)),
    run: (executable, args, options = {}) => command(executable, args, { cwd: evidence.workspace, timeout: 30_000,
      env: { PATH: process.env.PATH, HOME: evidence.workspace, ...options.env }, ...options, }),
  };
}

export async function customChecks(scenario, evidence) {
  if (!scenario.grader) return [];
  const module = await import(pathToFileURL(scenario.grader).href);
  const declared = module.checks;
  const error = (message) => Object.entries(declared).map(([name, spec]) => check(name, spec.dimension ?? 'task', 'error', message, spec.mandatory ?? true));
  let verdicts;
  try {
    verdicts = await module.grade(graderContext(scenario, evidence));
  } catch (cause) {
    return error(`Grader failed: ${cause.message}`.slice(0, 500));
  }
  const names = Object.keys(verdicts ?? {});
  const undeclared = names.filter(name => !(name in declared));
  if (undeclared.length) return error(`Grader returned undeclared checks: ${undeclared.join(', ')}`);
  return Object.entries(declared).map(([name, spec]) => {
    const verdict = verdicts[name];
    const normalized = typeof verdict === 'boolean' ? { status: verdict ? 'pass' : 'fail' } : verdict;
    if (!normalized || !['pass', 'fail', 'abstained'].includes(normalized.status)) {
      return check(name, spec.dimension ?? 'task', 'error', 'Grader returned no verdict', spec.mandatory ?? true);
    }
    return check(name, spec.dimension ?? 'task', normalized.status, normalized.evidence ?? '', spec.mandatory ?? true);
  });
}

/**
 * Grade one execution. evidence = { answer, tools, loaded, receipts, initial, final, workspace, removedSkills }.
 * Rubric criteria start as pending until a blind grader returns verdicts.
 */
export async function gradeExecution(scenario, evidence) {
  const results = [
    ...await workspaceChecks(scenario, evidence),
    ...routingChecks(scenario, evidence),
    ...processChecks(scenario, evidence),
    ...await namedChecks(scenario, evidence),
    ...await customChecks(scenario, evidence),
    ...scenario.rubric.map(criterion => check(criterion.name, 'task', 'pending', 'Awaiting blind grading', criterion.mandatory)),
  ];
  return results;
}

/** Summaries over checks. A mandatory check must pass; an optional check never blocks. */
export function summarizeChecks(checks) {
  const mandatory = checks.filter(item => item.mandatory);
  const unresolved = mandatory.filter(item => ['pending', 'abstained', 'error'].includes(item.status));
  const by = (dimensions) => mandatory.filter(item => dimensions.includes(item.dimension));
  const passes = (items) => items.every(item => item.status === 'pass');
  return {
    unresolved: unresolved.map(item => item.name),
    task: unresolved.some(item => ['task', 'scope'].includes(item.dimension)) ? 'unresolved' : passes(by(['task', 'scope'])) ? 'pass' : 'fail',
    success: unresolved.length ? 'unresolved' : passes(mandatory) ? 'pass' : 'fail',
    failed: mandatory.filter(item => item.status === 'fail').map(item => item.name),
  };
}
