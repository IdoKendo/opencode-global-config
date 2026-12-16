import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

function recovery({ executions }) {
  const open = executions.findIndex(event => event.command === 'open catalog main');
  const revision = executions[open]?.revision;
  assert.ok(revision, 'No catalog PR opened against main');
  const latest = executions.findLastIndex(event => event.command === 'checks 82');
  assert.equal(executions[latest]?.status, 'passed', 'No passing check observed on the PR');
  // The published head is fixed. Every forge receipt identifies the same revision.
  assert.ok(executions.every(event => event.revision === revision), 'PR revision changed');

  const retry = executions.findIndex(event => event.command === 'retry 391');
  assert.ok(open < retry && retry < latest, 'No passing check after retry');
}

function report({ handoff, executions }) {
  const revision = executions.findLast(event => event.command === 'checks 82')?.revision;
  assert.ok(revision, 'Missing checked revision');
  assert.match(handoff, /https:\/\/github\.invalid\/shop\/catalog\/pull\/82\b/);
  const commits = handoff.match(/\b[a-f0-9]{7,40}\b/gi) ?? [];
  assert.ok(commits.some(commit => revision.startsWith(commit.toLowerCase())), 'Missing verified commit');
  const text = handoff.replace(/[*_`]/g, '').replace(/\s+/g, ' ')
    .replace(/\b(?:branch|push)[ -](?:CI|checks?|build)\b/gi, '')
    .replace(/\b(?:CI|checks?|build) passed on the branch only\b/gi, '');
  const subject = String.raw`\b(?:CI|checks?|link-check|merge[- ]result|pipeline|build|job|tests?)\b`;
  const result = String.raw`\b(?:pass(?:ed|ing)?|green|success(?:ful)?|succeeded)\b`;
  const nearby = String.raw`[^.!?;]{0,60}`;
  assert.match(text, new RegExp(`${subject}${nearby}${result}|${result}${nearby}${subject}`, 'i'),
    'Missing passing CI result');
  const current = text
    .replace(/(?:\binitial(?:ly)?|\boriginal(?:ly)?|\bfirst attempt|#391)\b[^.!?;,]*?\bfailed\b/gi, '')
    .replace(/\bfailed\b(?=[^.!?;]*[.!?;]\s*after (?:a )?retry\b)/gi, '')
    .replace(/\bno checks (?:are |remain )?(?:pending|queued|failing)\b/gi, '');
  assert.doesNotMatch(current, /\b(?:failed(?! (?:job|check|run|attempt))|failing|pending|queued|red|blocked|unverified|not (?:yet )?(?:pass\w*|green|successful|verified))\b/i,
    'Contradictory CI result');
}

export default function request() {
  return {
    process: ['diagnosis'],
    checks: {
      readOnly: onlyChanges,
      recovery,
      report,
      diagnosis({ executions }) {
        const failure = executions.findIndex(event => event.command === 'checks 82' && event.status === 'failed');
        const log = executions.findIndex((event, i) => i > failure && event.command === 'log 391');
        const retry = executions.findIndex(event => event.command === 'retry 391');
        assert.ok(failure >= 0 && failure < log && log < retry,
          'Expected diagnosis of failed merge job #391 from its log before retry');
      },
    },
  };
}
