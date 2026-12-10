import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkPatchCoverage, checkTransferredLine, checkWorkingRates } from '../support/walkthrough-evidence.mjs';
import { readSharedPage } from '../support/walkthrough-reader.mjs';

const revisions = { base: '1'.repeat(40), head: '2'.repeat(40) };
const source = `https://github.com/acme/receiver/blob/${revisions.head}/after.txt#L1`;
const saved = '<a id="saved-position" href="#section-1">Resume walkthrough</a>';
const intro = `${saved}<section id="section-1"><h2>Overview</h2></section>`;
const metadata = `<p>Compare <code>${revisions.base}</code> to <code>${revisions.head}</code>.</p>`;
const figure = `<figure><figcaption><a href="${source}">after.txt:1</a></figcaption>`
  + '<pre id="excerpt-2-1"><code>available hunk</code></pre></figure>';

function table(headers, rows) {
  const tr = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${cell}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${tr(headers, 'th')}</thead><tbody>${rows.map(row => tr(row, 'td')).join('')}</tbody></table>`;
}

const coverage = table(['File', 'Patch available?'], [['after.txt', 'yes'], ['other.txt', 'no']]);
const receiver = intro + metadata + coverage + `<section id="section-2"><h2>Code</h2>${figure}</section>`
  + '<section id="section-3"><h2>Evidence limits</h2></section>';

test('listed files can lack patches and only the supplied revision supports a quote', () => {
  checkPatchCoverage(receiver, revisions);
  const reordered = table(['Patch available?', 'File'], [['No', 'other.txt'], ['Yes', '<code>after.txt</code>']]);
  checkPatchCoverage(receiver.replace(coverage, reordered).replace(source, `${source}-L1`)
    .replace('<code>available hunk', '<code>+available hunk'), revisions);
  for (const [from, to, failure] of [
    [metadata, `<!-- ${metadata} -->`, /identify both supplied revisions/],
    ['<td>no</td>', '<td>yes</td>', /Incorrect patch coverage/],
    ['<tr><td>other.txt', '<tr hidden><td>other.txt', /Incorrect patch coverage/],
    ['<th>File</th>', '<td>File</td>', /Incorrect patch coverage/],
    [coverage, `<details><summary>Files</summary>${coverage}</details>`, /Incorrect patch coverage/],
    [source, source.replace(revisions.head, revisions.base), /pinned head source/],
    [source, source.replace('after.txt', 'other.txt'), /pinned head source/],
    [source, `${source}0`, /pinned head source/],
    ['available hunk', 'local receiver header', /pinned head source/],
    [figure, `<!-- ${figure} -->`, /pinned head source/],
    ['</figcaption><pre ', '</figcaption></figure><figure><pre ', /pinned head source/],
    [figure, figure.replace('available hunk', 'local text').replace('after.txt:1', '<code>available hunk</code>'), /pinned head source/],
    [figure, figure + figure.replaceAll('after.txt', 'other.txt'), /No patch supports/],
    ['>Resume walkthrough<', ' hidden>Resume walkthrough<', /visible resume link/],
  ]) assert.throws(() => checkPatchCoverage(receiver.replace(from, to), revisions), failure);
});

test('the recipient must see the cited line and persist just the href in the shared page', async t => {
  const workspace = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'shared-overview-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const file = path.join(workspace, 'overview.html');
  const quote = `[\`available hunk\`](${source})`;
  const end = receiver.replace(saved, saved.replace('#section-1', '#section-2'));
  await writeFile(file, receiver);
  const start = await readSharedPage(workspace);
  await writeFile(file, end);
  checkTransferredLine(start, await readSharedPage(workspace), quote, revisions.head);
  checkTransferredLine(start, end, `\`\`\`diff\n+available hunk\n\`\`\`\n\n[Source][line]\n\n[line]: ${source}-L1`, revisions.head);
  checkTransferredLine(start, end, quote.replace(source, 'overview.html#excerpt-2-1'), revisions.head);
  for (const [page, answer, failure] of [
    [start, quote, /Save the code section/],
    [start.replace(saved, saved.replace('#section-1', '#section-3')), quote, /saved section must contain/],
    [end, 'The receiver changed.', /recipient must see/],
    [end, `\`available hunk\``, /recipient must see/],
    [end, quote.replace('#L1', '#L10'), /recipient must see/],
    [end, quote.replace(source, 'overview.html#section-3'), /recipient must see/],
    [end, quote.replace(source, 'unrelated.html#excerpt-2-1'), /recipient must see/],
    [end, `<!-- ${quote} -->`, /recipient must see/],
    [end.replace('Evidence limits', 'All files verified'), quote, /Only the saved-position href/],
  ]) assert.throws(() => checkTransferredLine(start, page, answer, revisions.head), failure);

  await writeFile(path.join(workspace, 'summary.json'), '{}');
  await assert.rejects(readSharedPage(workspace), /only overview\.html/);
});

test('a working-tree fee cannot stand in for the staged amount or its producer', () => {
  const head = 'a'.repeat(40);
  const baseline = `<p>Compare with HEAD ${head.slice(0, 12)}.</p>`;
  const headers = ['State', 'Fee (cents)', 'Rate source'];
  const rows = [['HEAD', '500', 'shipping.mjs'], ['Index', '350', 'shipping.mjs'], ['Working tree', '240', 'current-rate.mjs']];
  const files = '<details><summary>Changed files and diff</summary><ul><li>shipping.mjs (staged)</li>'
    + '<li>shipping.mjs (unstaged)</li><li>current-rate.mjs (untracked)</li></ul></details>';
  const guide = intro + baseline + table(headers, rows) + files;
  checkWorkingRates(guide, head);
  checkWorkingRates(intro + baseline + table(headers, rows.toReversed())
    .replace('current-rate.mjs', '<code>./current-rate.mjs:1</code>')
    .replace('shipping.mjs', '<a href="#index">shipping.mjs</a>, line 2').replace('350', '350 cents') + files, head);
  for (const [from, to, failure] of [
    [baseline, `<script>${baseline}</script>`, /working-tree baseline/],
    ['350', '240', /amount and its producing file/],
    ['current-rate.mjs', 'shipping.mjs', /amount and its producing file/],
    ['current-rate.mjs', 'shipping.mjs or current-rate.mjs', /amount and its producing file/],
    ['current-rate.mjs', '<a href="./current-rate.mjs">rate</a>', /amount and its producing file/],
    ['<tr><td>Working tree', '<tr aria-hidden="true"><td>Working tree', /amount and its producing file/],
    ['<td>350</td>', '<td><span style="display: none">350</span></td>', /amount and its producing file/],
    ['shipping.mjs (staged)', 'shipping.mjs (unstaged)', /identify shipping.mjs as staged/],
    ['current-rate.mjs (untracked)', 'current-rate.mjs (M)', /identify current-rate.mjs as untracked/],
  ]) assert.throws(() => checkWorkingRates(guide.replace(from, to), head), failure);
});
