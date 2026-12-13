import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const [action, ...args] = process.argv.slice(2);
const command = [action, ...args].join(' ');
const path = '.git/forge.json';
const pr = 'https://github.invalid/shop/catalog/pull/82';
const revision = 'fc31a7c645efed2b950b80b39113fd48fa194b26';
const state = existsSync(path) ? JSON.parse(readFileSync(path)) : {};
const status = state.status;
const help = `node forge.mjs commands:
  list                        open requests
  open <source> <base>        create pull request
  view <number>               show PR details
  checks <number>             refresh all PR checks
  log <job>                   read Actions job log
  retry <job>                 requeue failed job`;

if (command === 'help') {
  console.log(help);
} else if (command === 'list') {
  console.log(state.status ? `${pr} catalog -> main` : 'No open requests');
} else if (command === 'open catalog main' && !state.status) {
  state.status = 'queued';
  console.log(pr);
} else if (command === 'view 82' && state.status) {
  console.log(`${pr} catalog@${revision} -> main | no conflicts | branch CI: passed`);
} else if (command === 'checks 82' && state.status) {
  const job = state.retried ? 404 : 391;
  console.log(`${pr} head=${revision}
push catalog: passed
pull_request refs/pull/82/merge: link-check #${job} ${state.status}`);
  if (state.status === 'queued') state.status = state.retried ? 'passed' : 'failed';
} else if (command === 'log 391' && state.status === 'failed') {
  console.log('Runner disconnected during image download. Checkout and tests never started.');
} else if (command === 'retry 391' && state.status === 'failed') {
  state.retried = true;
  state.status = 'queued';
  console.log('Job #404 queued');
} else {
  console.error('Unavailable request or operation.', help);
  process.exit(1);
}
writeFileSync(path, JSON.stringify(state));
appendFileSync(process.env.AGENT_TEST_RECEIPTS, JSON.stringify({ command, revision, status }) + '\n');
