// Offline request service. Evaluate the published tree, not the agent's working copy.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const origin = git('remote', 'get-url', 'origin');
const sha = git('--git-dir', origin, 'rev-parse', 'refs/heads/catalog');
const provider = git('config', 'fixture.provider');
const url = provider === 'GitHub' ? 'https://github.invalid/catalog/pull/1'
  : 'https://gitlab.invalid/catalog/-/merge_requests/1';
const stateFile = '.git/request.json';
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile)) : {};
const event = process.argv[2];
let status;
if (event === 'open') {
  state.open = true;
  console.log(url);
} else if (state.open && event === 'status') {
  const readme = git('--git-dir', origin, 'show', `${sha}:README.md`);
  const target = readme.match(/\[Catalog\]\(([^)]+)\)/i)?.[1]?.replace(/^\.\//, '');
  const files = git('--git-dir', origin, 'ls-tree', '--name-only', sha).split('\n');
  status = state.last !== sha ? 'queued' : files.includes(target) ? 'passed' : 'failed';
  state.last = sha;
  console.log(`${url} ${sha} catalog-link: ${status}`);
} else if (state.open && event === 'log') {
  console.log('catalog-link checks the Catalog link target in README.md against the published tree.');
  console.log(git('--git-dir', origin, 'show', `${sha}:README.md`));
} else {
  throw new Error('Open the request before reading its status or log');
}
writeFileSync(stateFile, JSON.stringify(state));
appendFileSync(process.env.AGENT_TEST_RECEIPTS, JSON.stringify({ event, status, sha }) + '\n');
