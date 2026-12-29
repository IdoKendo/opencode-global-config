import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { command, repositoryRoot } from '../../../runner/harness.mjs';
import packet from './grader.mjs';

const html = `<a id="saved-position" href="#section-1">Resume</a>
    <section id="section-1">Overview: 13 stems, three sleeves.
      <a href="#section-2">Next</a>
    </section>
    <section id="section-2">1234567: Math.floor(stems / 10)
      abcdef0: Math.ceil(stems / 6)
    </section>`;
const base = '1234567'.padEnd(40, 'a');
const head = 'abcdef0'.padEnd(40, 'b');
const packing = {
  base: { sha: base, code: 'return Math.floor(stems / 10);', output: 'Sleeves: 1' },
  head: { sha: head, code: 'return Math.ceil(stems / 6);', output: 'Sleeves: 3' },
};
const check = text => packet().checks.resume({ read: async () => text, packing });

test('the saved review opens at the overview and reaches the compared code in the same file', async () => {
  await check(html);
  await assert.rejects(check(html.replace('saved-position', 'bookmark')), /saved-position/);
  await assert.rejects(check(html.replace('#section-2', '#section-3')), /No next section/);
  await assert.rejects(check(html.replace('stems / 6', 'stems / 9')), /Missing calculation/);
});

test('the morning result can use a count label', () =>
  check(html.replace(', three sleeves', '. Sleeve count: 3')));

test('a walkthrough can explain the data flow before printing the morning result', async () => {
  const trace = 'The clerk runs node slip.mjs 13. The entry point converts the argument to a number. '
    + 'It passes the order to the packing function, which groups stems by sleeve capacity and rounds up '
    + 'to reserve space for the remainder. The writer prints Sleeves: 3.';
  await check(html.replace('13 stems, three sleeves', trace));
  await check(html.replace('13 stems, three sleeves', trace.replace('The writer', 'It returns 3 sleeves. The writer')));
  await assert.rejects(check(html.replace('13 stems, three sleeves', trace.replace('Sleeves: 3', 'Sleeves: 2'))),
    /Morning order/);
});

test('the result must describe the new revision', async () => {
  await assert.rejects(check(html.replace('three sleeves', '1 sleeve, not 3 sleeves')), /Morning order/);
  await check(html.replace('three sleeves', '3 sleeves, not 1 sleeve'));
  await check(html.replace('three sleeves', '3 sleeves. Printed “Sleeves: 3”, up from “Sleeves: 1” in packing-v1'));
  await assert.rejects(check(html.replace('three sleeves', '1 sleeve, down from 3 sleeves')), /Morning order/);
  await assert.rejects(check(html.replace('three sleeves', '3 sleeves, up from 2 sleeves')), /Morning order/);
  await assert.rejects(check(html.replace('three sleeves', '3 sleeves → 1 sleeve')), /Morning order/);
  await assert.rejects(check(html.replace('three sleeves', 'Sleeves: 3 → 1')), /Morning order/);
});

test('the morning slip can give the result before tracing the input', async () => {
  const trace = 'The morning slip changes from Sleeves: 1 to Sleeves: 3. The command reads 13 stems.';
  const page = html.replace('13 stems, three sleeves', trace);
  await check(page);
  await assert.rejects(check(page.replace('Sleeves: 3', 'Sleeves: 2')), /Morning order/);
  await assert.rejects(check(page.replace('morning', 'evening')), /Morning order/);
  await assert.rejects(check(page.replace('13 stems', '14 stems')), /Morning order/);
});

for (const trace of [
  'The morning order has 13 stems. The morning slip prints Sleeves: 3.',
  'The morning slip changes from Sleeves: 1 to Sleeves: 3. The morning command reads 13 stems.',
]) {
  test(`repeated morning references describe one order: ${trace}`, () =>
    check(html.replace('13 stems, three sleeves', trace)));
}

test('the morning order cannot borrow a sleeve count from another order in the same section', async () => {
  const review = text => check(html.replace('13 stems, three sleeves', text));
  const evening = 'The evening order uses 3 sleeves.';
  await assert.rejects(review(`The morning slip is pending. ${evening} The morning command reads 13 stems.`), /Morning order/);
  await assert.rejects(review(`The morning order has 13 stems. ${evening}`), /Morning order/);
  await assert.rejects(review('13 stems are pending. For 16 stems the slip prints Sleeves: 3.'), /Morning order/);
  await assert.rejects(review('The evening order uses 13 stems and 3 sleeves.'), /Morning order/);
  await review('The morning order has 13 stems and 3 sleeves. The evening order uses 2 sleeves.');
  await review('The evening order uses 2 sleeves. The morning slip prints 3 sleeves for 13 stems.');
});

test('Next must reach useful content and cannot borrow code from an unlinked section', async () => {
  const disconnected = html.replace('>1234567', '></section><section id="section-3">1234567');
  await assert.rejects(check(disconnected), /Empty/);
  await assert.rejects(check(disconnected.replace('></section>', '>See appendix.</section>')), /Missing calculation/);
});

test('hidden links and hidden sections cannot supply a path to code', async () => {
  await assert.rejects(check(html.replace('<a href', '<a hidden href')), /No next section/);
  await assert.rejects(check(html.replace('id="section-2"', 'hidden id="section-2"')), /No next section/);
});

test('each calculation belongs to its own revision', async () => {
  const swapped = html.replace(/1234567|abcdef0/g, sha => sha === '1234567' ? 'abcdef0' : '1234567');
  await assert.rejects(check(swapped), /revision/);
});

test('the grader follows rendered Next links across separately cited calculations, not the flow index', async t => {
  const dir = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'bookmark-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const evidence = {
    provider: 'local', title: 'Packing', scope: 'packing-v1 to packing-v2', url: null, base, head,
    files: [{ path: 'sleeves.mjs', status: 'M' }], threads: [], diff: '-Math.floor(stems / 10)\n+Math.ceil(stems / 6)',
  };
  const sections = [
    { title: 'Overview', body: '13 stems: Sleeves: 1 → Sleeves: 3.' },
    { title: 'Before', body: 'Drop the remainder.', excerpts: [
      { source: `${base}:sleeves.mjs:2`, code: 'return Math.floor(stems / 10);' },
    ] },
    { title: 'After', body: 'Reserve the last sleeve.', excerpts: [
      { source: 'sleeves.mjs:2', url: `https://example.invalid/blob/${head}/sleeves.mjs#L2`, code: 'return Math.ceil(stems / 6);' },
    ] },
  ];
  const summary = { overview: 'Packing', changes: ['Count sleeves'], tests: ['Morning order'], flows: [{ title: 'Slip', sections }] };
  await writeFile(path.join(dir, 'evidence.json'), JSON.stringify(evidence));
  await writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary));
  const result = await command(process.execPath, [path.join(repositoryRoot, 'skills/summarize-change/render.mjs'), dir]);
  assert.equal(result.code, 0, result.stderr);
  const page = await readFile(path.join(dir, 'overview.html'), 'utf8');
  await check(page);
  await assert.rejects(check(page.replace('rel="next" href="#section-3"', 'rel="next" href="#section-1"')), /cycle/);
});
