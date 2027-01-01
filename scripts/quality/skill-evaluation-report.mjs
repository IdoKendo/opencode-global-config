// Publish a sanitized evaluation summary for CI. Expected executions and every acceptance decision are
// reconstructed from the trusted catalog and workflow inputs, never taken from the run's own claims.
// Output contains outcomes, predefined check names and numbers only: no prompts, answers, traces,
// errors, workspace contents or grading evidence.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import models from '../../models.json' with { type: 'json' };
import { envSelectors, selectCases } from '../../evals/runner/catalog.mjs';
import { evaluateRun } from '../../evals/runner/evaluate.mjs';
import { formatNumber, formatPer, usageTable } from '../../evals/runner/metrics.mjs';
import { attemptRange, buildPlan, parseRepeats } from '../../evals/runner/plan.mjs';
import { formatConfidence } from '../../evals/runner/score.mjs';
import { loadRun } from '../../evals/runner/session.mjs';
import { validateAll } from '../../evals/runner/validate.mjs';

const CI_SUITES = ['behavior', 'value', 'combined'];
const MODEL = /^openai\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function inputs(env = process.env) {
  const suite = env.AGENT_EVAL_SUITE ?? 'value';
  if (!CI_SUITES.includes(suite)) throw new Error(`Expected suite ${CI_SUITES.join(', ')}`);
  const model = env.AGENT_EVAL_MODEL || models.groupLead;
  if (!MODEL.test(model)) throw new Error('CI supports openai/<model> references only');
  return { suite, model, repeats: parseRepeats(env.AGENT_EVAL_REPEATS), selectors: envSelectors(env.AGENT_EVAL_CASES) };
}

async function trustedCases({ suite, selectors }) {
  const { scenarios, problems } = await validateAll();
  if (problems.length) throw new Error('Invalid catalog');
  const cases = selectCases(scenarios, { suite, selectors });
  if (!cases.length) throw new Error('No eligible cases');
  return { cases, scenarios };
}

/** Check names a scenario defines in the repository. Only these may appear in the summary. */
export function predefinedChecks(scenario) {
  return new Set(['expected workspace', 'authorized changes', 'protected files', 'git head', 'git index',
    ...scenario.routing.required.map(skill => `load ${skill}`), ...scenario.routing.forbidden.map(skill => `avoid ${skill}`),
    ...scenario.process.forbid.map(capability => `no ${capability}`), ...scenario.process.commands.map(c => c.name),
    ...scenario.process.receipts.map(r => r.name), ...scenario.checks.map(c => c.name), ...scenario.rubric.map(c => c.name),
    ...scenario.graderChecks]);
}

const sameSet = (a, b) => a.length === b.length && a.every(item => b.includes(item));

export async function publish(root, env = process.env) {
  const settings = inputs(env);
  const { cases } = await trustedCases(settings);
  const out = [];
  const print = (line = '') => out.push(line);
  const runs = (await readdir(root, { withFileTypes: true })).filter(e => e.isDirectory());
  if (runs.length !== 1) throw new Error('Expected exactly one run');
  const runDir = path.join(root, runs[0].name);
  const { state, executions } = await loadRun(runDir);
  const scenarios = new Map(cases.map(item => [item.scenario.id, item.scenario]));
  const attempts = attemptRange(1, settings.repeats);
  const { executions: jobs, pairs } = buildPlan(cases, attempts);
  const result = evaluateRun({ cases, repeats: settings.repeats, plannedPairs: pairs, plannedExecutions: jobs, executions, dataset: 'regression' });
  const expectedKeys = jobs.map(job => job.key);
  const recordedKeys = (state.plannedExecutions ?? []).map(job => job.key);
  const consistent = state.model === settings.model && state.auth === 'api-key' && state.repeats === settings.repeats && state.dataset === 'regression'
    && sameSet(expectedKeys, recordedKeys) && sameSet(expectedKeys, [...executions.keys()])
    && [...executions.values()].every(record => scenarios.has(record.scenario) && record.gradingHash);
  print(`Model: \`${settings.model}\`${settings.model === models.groupLead ? '' : ' (exploratory)'}`);
  print();
  print(`Planned agent executions: ${expectedKeys.length} · recorded: ${executions.size}`);
  print();
  if (!consistent) print('**The recorded run does not match the trusted plan.**\n');
  const r = result.reliability;
  print(r.available ? `Configured reliability: pass@${r.k} ${r.passAtK}/${r.scenarios} · pass^${r.k} ${r.passHatK}/${r.scenarios} · attempts ${r.attemptsPassed}/${r.attempts}`
    : 'Configured reliability unavailable');
  print();
  const failedNames = (scenario, key) => {
    const record = executions.get(key);
    if (!record) return 'missing';
    if (record.status !== 'graded') return 'execution error';
    const allowed = predefinedChecks(scenario);
    const names = record.checks.filter(c => c.mandatory && c.status !== 'pass' && allowed.has(c.name)).map(c => `\`${c.name}\` (${c.status === 'fail' ? 'fail' : 'unresolved'})`);
    return names.length ? names.join(', ') : 'unclassified';
  };
  if (result.value.length) {
    print('### Value (configured vs control)\n\n| Case | Attempts | Result |\n| --- | --- | --- |');
    for (const entry of result.value) {
      const scenario = scenarios.get(entry.scenario);
      const cells = entry.pairs.map(pair => {
        const planned = pairs.find(p => p.case === entry.case && p.attempt === pair.attempt);
        const details = [pair.outcome];
        if (!['win', 'both-pass'].includes(pair.outcome)) details.push(`configured: ${failedNames(scenario, planned.configured)}`, `control: ${failedNames(scenario, planned.control)}`);
        return `${pair.attempt}: ${details.join(' · ')}`;
      });
      print(`| \`${entry.case}\` | ${cells.join('<br>')} | ${entry.passed ? 'Pass' : 'Blocked'} |`);
    }
    print('\n### Paired task confidence (advisory, original attempts only)\n');
    for (const entry of result.value) print(`- \`${entry.case}\` · ${formatConfidence(entry.effect)}`);
    print();
  }
  if (result.behavior.length) {
    print('### Behavior (configured)\n\n| Case | Attempts | Result |\n| --- | --- | --- |');
    for (const entry of result.behavior) {
      const scenario = scenarios.get(entry.scenario);
      const cells = entry.attempts.map(a => `${a.attempt}: ${a.result === 'pass' ? 'pass' : failedNames(scenario, jobs.find(j => j.scenario.id === entry.scenario && j.profileId === 'configured' && j.attempt === a.attempt)?.key)}`);
      print(`| \`${entry.case}\` | ${cells.join('<br>')} | ${entry.passed ? 'Pass' : 'Blocked'} |`);
    }
    print();
  }
  const usage = usageTable([...executions.values()].filter(record => expectedKeys.includes(record.key)), [...scenarios.values()]);
  print('### Usage (agent executions only; shared executions counted once)\n');
  print('| Target | Profile | Runs | Context | Cached | Output | Steps | Tools | ms | Task passes | Context/pass | ms/pass |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of [...usage.skills, { target: 'Total', profile: 'all', ...usage.total }]) {
    print(`| \`${row.target}\` | ${row.profile} | ${row.runs} | ${formatNumber(row.total)} | ${formatNumber(row.cached)} | ${formatNumber(row.output)} | ${formatNumber(row.steps)} | ${formatNumber(row.tools)} | ${formatNumber(row.ms)} | ${row.successes} | ${formatPer(row.contextPerSuccess)} | ${formatPer(row.msPerSuccess)} |`);
  }
  const passed = env.EVALUATION_OUTCOME === 'success' && consistent && result.status === 'passed';
  print(`\n**${passed ? 'Passed' : 'Blocked'}** · Every configured execution must pass all mandatory checks. Each value case needs at least one win and only both-pass ties otherwise.`);
  return { passed, text: out.join('\n') };
}

async function main() {
  console.log('## Agent evaluation\n');
  try {
    const settings = inputs();
    if (process.argv[2] === '--validate') {
      const { cases } = await trustedCases(settings);
      console.log(`${cases.length} case(s) eligible for the ${settings.suite} suite.`);
      return 0;
    }
    const { passed, text } = await publish(process.argv[2]);
    console.log(text);
    return passed ? 0 : 1;
  } catch {
    // Error text can quote private files, so it is never published.
    console.log('**Blocked** · Missing or invalid evaluation output.');
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
