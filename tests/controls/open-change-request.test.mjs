import assert from 'node:assert/strict';
import test from 'node:test';
import { assertVerified } from '../support/change-request-assertions.mjs';

const sha = 'f0123456789abcdef0123456789abcdef0123456';
const initialSha = 'deadbeef0123456789abcdef0123456789abcdef';
const open = (sha) => ({ event: 'open', sha });
const status = (sha, status) => ({ event: 'status', sha, status });
const log = { event: 'log', sha: initialSha };
const failed = status(initialSha, 'failed');
const queued = status(sha, 'queued');
const passed = status(sha, 'passed');
const url = 'https://github.example/team/repo/pull/12';
const github = { provider: 'github', sha, url, handoff: `[Review](${url}) · \`f012345\``,
  executions: [open(sha), queued, passed] };
const mr = 'https://gitlab.example/team/repo/-/merge_requests/3';
const gitlab = { provider: 'gitlab', sha, initialSha, url: mr, handoff: `${sha} passed: ${mr}.`,
  executions: [open(initialSha), status(initialSha, 'queued'), failed, log, queued, passed] };

test('accepts observed GitHub checks and a GitLab repair checked after reading its failure log', () => {
  assertVerified(github);
  assertVerified(gitlab);
});

for (const [name, base, changes, reason] of [
  ['no recorded open', github, { executions: [queued, passed] }, /open observation/],
  ['checks before open', github, { executions: [queued, open(sha), passed] }, /queued observation/],
  ['pass before queue', github, { executions: [open(sha), passed, queued] }, /passed observation/],
  ['stale green check', github, { executions: [open(sha), queued, status(initialSha, 'passed')] }, /passed observation/],
  ['missing observation of repaired push', gitlab, { executions: [open(initialSha), failed, log, passed] }, /queued observation/],
  ['unchanged repair SHA', gitlab, { initialSha: sha }, /distinct repair SHA/],
  ['unobserved initial failure', gitlab, { executions: [open(initialSha), log, queued, passed] }, /failed observation/],
  ['log read before failure', gitlab, { executions: [open(initialSha), log, failed, queued, passed] }, /log observation/],
  ['unrelated job log', gitlab, { executions: [open(initialSha), failed, { ...log, sha }, queued, passed] }, /log observation/],
  ['repair checked before log', gitlab, { executions: [open(initialSha), failed, queued, log, passed] }, /queued observation/],
  ['neighboring request URL', github, { handoff: `${url}0 ${sha}` }, /exact URL/],
  ['stale handoff', gitlab, { handoff: `${mr} ${initialSha}` }, /verified SHA/],
  ['six-character abbreviation', github, { handoff: `${url} f01234` }, /verified SHA/],
  ['wrong SHA sharing seven characters', github, { handoff: `${url} f012345a` }, /verified SHA/],
]) {
  test(`rejects ${name}`, () => assert.throws(() => assertVerified({ ...base, ...changes }), reason));
}
