// Machine-readable and standalone HTML reports. Raw transcripts stay in per-execution evidence files.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import Handlebars from 'handlebars';
import { formatNumber, formatPer, judgeTotals, pairedDifferences, usageTable } from './metrics.mjs';
import { formatConfidence } from './score.mjs';

export const REPORT_SCHEMA = 1;

/** Execution record without raw text, safe to aggregate. Evidence strings are bounded. */
export function slimExecution(record) {
  return { ...record, checks: record.checks.map(check => ({ ...check,
    evidence: Array.isArray(check.evidence) ? check.evidence.slice(0, 20) : String(check.evidence ?? '').slice(0, 1000) })) };
}

export function buildReport({ state, cases, result, executions, judges, notes }) {
  const scenarios = [...new Map(cases.map(item => [item.scenario.id, item.scenario])).values()];
  const records = [...executions.values()];
  return {
    schema: REPORT_SCHEMA,
    run: state.run, createdAt: state.createdAt, finishedAt: new Date().toISOString(),
    suite: state.suite, dataset: state.dataset, model: state.model, judgeModel: state.judgeModel,
    auth: state.auth, runtime: state.runtime, source: state.source, repeats: state.repeats,
    planned: { executions: state.plannedExecutions.length, pairs: state.plannedPairs.length, judgeCalls: state.judgeCalls },
    completed: records.filter(record => record.status === 'graded').length,
    errors: records.filter(record => record.status === 'error').map(record => ({ key: record.key, ...record.error })),
    wallMs: state.wallMs,
    cases: cases.map(item => ({ key: item.key, type: item.type, scenario: item.scenario.id, target: item.scenario.target,
      title: item.comparison?.title ?? item.scenario.title,
      prompt: item.scenario.prompt,
      comparison: item.comparison ? { name: item.comparison.name, kind: item.comparison.kind, status: item.comparison.status,
        skill: item.comparison.skill, section: item.comparison.section } : undefined })),
    behavior: result.behavior, value: result.value, negative: result.negative, routing: result.routing,
    reliability: result.reliability, missing: result.missing, unplanned: result.unplanned,
    usage: usageTable(records, scenarios), paired: pairedDifferences(state.plannedPairs.filter(pair => executions.has(pair.configured)), executions),
    judges: { ...judgeTotals(judges), batches: judges },
    executions: records.map(slimExecution),
    status: state.pending ? 'pending' : result.status,
    notes,
  };
}

const TEMPLATE = Handlebars.compile(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Agent evaluation · {{report.run}}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:2rem auto;max-width:1200px;padding:0 1rem;color:#1d1d1f}
h1{font-size:1.4rem}h2{margin-top:2rem;border-bottom:1px solid #ddd;padding-bottom:.25rem}
table{border-collapse:collapse;width:100%;margin:.5rem 0}td,th{border:1px solid #ddd;padding:.3rem .5rem;text-align:left;vertical-align:top}
th{background:#f5f5f7}.pass,.passed,.win,.both-pass,.improvement{color:#0a7d32}.fail,.blocked,.loss,.both-fail,.regression,.error{color:#b3261e}
.pending,.unresolved,.inconclusive,.unavailable,.abstained{color:#8a5a00}code{font-size:.9em}details{margin:.5rem 0}
.num{text-align:right;font-variant-numeric:tabular-nums}.muted{color:#666}
</style></head><body>
<h1>Agent evaluation · <span class="{{report.status}}">{{report.status}}</span></h1>
<p><b>Suite</b> {{report.suite}} · <b>Dataset</b> {{report.dataset}} · <b>Model</b> <code>{{report.model}}</code> · <b>Auth</b> {{report.auth}} ·
<b>Runtime</b> {{report.runtime}} · <b>Repeats</b> {{report.repeats}} · <b>Source</b> <code>{{report.source.revision}}</code>{{#if report.source.dirty}} (dirty){{/if}}</p>
<p><b>Executions</b> {{report.completed}}/{{report.planned.executions}} graded · <b>Judge calls</b> {{report.judges.calls}}/{{report.planned.judgeCalls}} ·
<b>Wall clock</b> {{ms report.wallMs}} · <b>Accumulated agent time</b> {{ms report.usage.total.ms}}</p>
{{#each report.notes}}<p class="muted">{{this}}</p>{{/each}}
{{#if report.errors.length}}<h2>Execution errors</h2><table><tr><th>Execution</th><th>Stage</th><th>Message</th></tr>
{{#each report.errors}}<tr><td><code>{{key}}</code></td><td>{{stage}}</td><td>{{message}}</td></tr>{{/each}}</table>{{/if}}
{{#if report.missing.length}}<p class="blocked">Missing executions: {{report.missing.length}}</p>{{/if}}
<h2>Reliability</h2><p>{{reliability report.reliability}}</p>
{{#if report.behavior.length}}<h2>Behavior</h2><table><tr><th>Case</th><th>Attempts</th><th>Result</th></tr>
{{#each report.behavior}}<tr><td><code>{{case}}</code></td><td>{{#each attempts}}{{attempt}}: <span class="{{result}}">{{result}}</span>{{#if failed.length}} ({{join failed}}){{/if}}<br>{{/each}}</td>
<td class="{{#if passed}}passed{{else}}blocked{{/if}}">{{#if passed}}Pass{{else}}Blocked: {{blockers this}}{{/if}}</td></tr>{{/each}}</table>{{/if}}
{{#if report.value.length}}<h2>Value</h2><table><tr><th>Case</th><th>Pairs</th><th>Effect (advisory)</th><th>Result</th></tr>
{{#each report.value}}<tr><td><code>{{case}}</code><br><span class="muted">{{kind}} · {{status}}</span></td>
<td>{{#each pairs}}{{attempt}}: <span class="{{outcome}}">{{outcome}}</span>{{#if reason}} <span class="muted">({{reason}})</span>{{/if}}<br>{{/each}}</td>
<td>{{confidence effect}}</td><td class="{{#if passed}}passed{{else}}blocked{{/if}}">{{#if passed}}Pass{{else}}Blocked: {{blockers this}}{{/if}}</td></tr>
{{/each}}</table>{{/if}}
{{#if report.negative.length}}<h2>Negative routing</h2><p>{{routing report.routing}}</p><table><tr><th>Case</th><th>Attempts</th><th>Result</th></tr>
{{#each report.negative}}<tr><td><code>{{case}}</code></td><td>{{#each attempts}}{{attempt}}: <span class="{{result}}">{{result}}</span>{{#if failed.length}} ({{join failed}}){{/if}}<br>{{/each}}</td>
<td class="{{#if passed}}passed{{else}}blocked{{/if}}">{{#if passed}}Pass{{else}}Blocked: {{blockers this}}{{/if}}</td></tr>{{/each}}</table>{{/if}}
<h2>Usage</h2><p class="muted">Context = fresh input (including cache writes) + cached reads. Failed attempts count in totals. Judges are excluded.</p>
<table><tr><th>Scenario</th><th>Profile</th><th class="num">Runs</th><th class="num">Context</th><th class="num">Cached</th><th class="num">Output</th><th class="num">Steps</th><th class="num">Tools</th><th class="num">ms</th><th class="num">Task passes</th><th class="num">Context/pass</th><th class="num">ms/pass</th></tr>
{{#each report.usage.rows}}<tr><td><code>{{scenario}}</code></td><td>{{profile}}</td><td class="num">{{runs}}</td><td class="num">{{num total}}</td><td class="num">{{num cached}}</td><td class="num">{{num output}}</td><td class="num">{{num steps}}</td><td class="num">{{num tools}}</td><td class="num">{{num ms}}</td><td class="num">{{successes}}</td><td class="num">{{per contextPerSuccess}}</td><td class="num">{{per msPerSuccess}}</td></tr>{{/each}}
<tr><th colspan="2">Total</th><th class="num">{{report.usage.total.runs}}</th><th class="num">{{num report.usage.total.total}}</th><th class="num">{{num report.usage.total.cached}}</th><th class="num">{{num report.usage.total.output}}</th><th class="num">{{num report.usage.total.steps}}</th><th class="num">{{num report.usage.total.tools}}</th><th class="num">{{num report.usage.total.ms}}</th><th class="num">{{report.usage.total.successes}}</th><th class="num">{{per report.usage.total.contextPerSuccess}}</th><th class="num">{{per report.usage.total.msPerSuccess}}</th></tr></table>
{{#if report.paired.length}}<h3>Paired differences (configured − control, medians)</h3><table><tr><th>Case</th><th class="num">Context</th><th class="num">Steps</th><th class="num">Tools</th><th class="num">ms</th></tr>
{{#each report.paired}}<tr><td><code>{{case}}</code></td><td class="num">{{num medianContext}}</td><td class="num">{{num medianSteps}}</td><td class="num">{{num medianTools}}</td><td class="num">{{num medianMs}}</td></tr>{{/each}}</table>{{/if}}
<h2>Scenarios</h2>{{#each scenarios}}<details><summary><code>{{id}}</code> · {{title}}</summary><p><b>Prompt</b></p><pre>{{prompt}}</pre>
{{#each executions}}<h4><code>{{label}}</code> · attempt {{attempt}} · <span class="{{status}}">{{status}}</span>{{#if error}} · {{error.message}}{{/if}}</h4>
<p class="muted">Loaded: {{join loaded}} · Tools: {{toolCount}} · ms: {{num ms}} · evidence: <code>executions/{{dir}}/</code></p>
<table><tr><th>Check</th><th>Dimension</th><th>Status</th><th>Evidence</th></tr>{{#each checks}}<tr><td>{{name}}</td><td>{{dimension}}{{#unless mandatory}} (optional){{/unless}}</td><td class="{{status}}">{{status}}</td><td>{{evidence evidence}}</td></tr>{{/each}}</table>
{{/each}}</details>{{/each}}
</body></html>`);

const helpers = {
  num: (value) => formatNumber(value),
  ms: (value) => (Number.isFinite(value) ? `${formatNumber(value / 1000, 1)} s` : '—'),
  per: (entry) => (entry ? formatPer(entry) : '—'),
  join: (items) => (items?.length ? items.join(', ') : '—'),
  evidence: (value) => (Array.isArray(value) ? value.join('; ') : value),
  confidence: (value) => (value ? formatConfidence(value) : '—'),
  blockers: (entry) => entry.blockers.map(b => `${b.type}${b.attempt ? ` @${b.attempt}` : ''}`).join(', '),
  reliability: (r) => (r?.available ? `pass@${r.k} ${r.passAtK}/${r.scenarios} · pass^${r.k} ${r.passHatK}/${r.scenarios} · attempts ${r.attemptsPassed}/${r.attempts}`
    : `Configured reliability unavailable${r?.reason ? `: ${r.reason}` : ''}`),
  routing: (r) => (r ? `Target false activations ${r.activated}/${r.graded}${r.rate === null ? ' (no graded attempts)' : ` (${(100 * r.rate).toFixed(1)}%)`} · ungraded ${r.ungraded} · unrelated activations ${r.unrelated.length}` : '—'),
};
for (const [name, fn] of Object.entries(helpers)) Handlebars.registerHelper(name, fn);

export function renderHtml(report, cases) {
  const scenarios = [...new Map(cases.map(item => [item.scenario.id, item.scenario])).values()].map(scenario => ({
    id: scenario.id, title: scenario.title, prompt: scenario.prompt,
    executions: report.executions.filter(record => record.scenario === scenario.id).sort((a, b) => a.attempt - b.attempt || a.label.localeCompare(b.label)),
  }));
  return TEMPLATE({ report, scenarios });
}

export async function writeReport(runDir, report, cases) {
  await writeFile(path.join(runDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(path.join(runDir, 'report.html'), renderHtml(report, cases));
}

/** One-line console summary per decision. */
export function consoleSummary(report) {
  const lines = [];
  for (const entry of report.behavior) lines.push(`behavior ${entry.case} · ${entry.passed ? 'pass' : `blocked (${helpers.blockers(entry)})`}`);
  for (const entry of report.value) {
    lines.push(`value    ${entry.case} · ${entry.passed ? 'pass' : `blocked (${helpers.blockers(entry)})`} · ${entry.pairs.map(p => p.outcome).join(' ')} · ${formatConfidence(entry.effect)}`);
  }
  for (const entry of report.negative) lines.push(`negative ${entry.case} · ${entry.passed ? 'pass' : `blocked (${helpers.blockers(entry)})`}`);
  if (report.routing) lines.push(helpers.routing(report.routing));
  lines.push(helpers.reliability(report.reliability));
  const total = report.usage.total;
  if (!total.runs) return lines;
  lines.push(`usage · context ${formatNumber(total.total)} · steps ${formatNumber(total.steps)} · tools ${formatNumber(total.tools)} · agent time ${helpers.ms(total.ms)} · context/pass ${formatPer(total.contextPerSuccess)}`);
  return lines;
}
