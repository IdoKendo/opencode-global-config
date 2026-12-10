import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdtemp, open, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { command, repositoryRoot } from '../support/harness.mjs';
import { attr, byId, elements, parsePage, savedSection, textOf } from '../support/review-html.mjs';

const probe = spawnSync('python3', ['-B', '-c', 'import jinja2'], { encoding: 'utf8' });
const missing = probe.error?.code === 'ENOENT' || /No module named 'jinja2'/.test(probe.stderr);
const options = { skip: missing && 'Python 3 and Jinja2 are optional for offline controls' };
const renderer = path.join(repositoryRoot, 'skills/summarize-change/render.py');
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const original = 'https://review.example.invalid/project/pull/2';
const changedFile = `https://review.example.invalid/project/blob/${head}/slip.py`;
const pinned = `https://review.example.invalid/project/blob/${base}/old.py#L9`;
const contract = { label: 'Slip <label> contract', url: 'https://docs.example.invalid/slips?example=&lt;label&gt;' };
const hosted = {
  provider: 'github', title: 'Print slips', url: original, base, head, warning: 'Partial diff',
  diff: '-<old>\n+<new>', files: [{ oldPath: 'old.py', path: 'slip.py', url: changedFile }],
  threads: [{ path: 'old.py', line: 9, side: 'LEFT', url: `${original}#comment`, body: 'Why remove <old>?' }],
};
const brief = { overview: 'The slip changes.', changes: ['Print <new>.'], tests: ['No run recorded.'] };
const flows = [
  { title: 'Print slip', sections: [
    { title: 'Overview', body: 'A scan prints a line.' },
    { title: 'Write line', body: 'Replace the previous label.', detail: 'Keep the <brackets>.', references: [contract],
      excerpts: [
        { code: 'return "<old>"', source: `${base}:old.py:9`, url: pinned },
        { code: 'return "<new>"', source: 'Working tree: slip.py:9' },
      ] },
  ] },
  { title: 'Log delivery', sections: [{ title: 'OVERVIEW', body: 'A log confirms delivery.', references: [] }] },
];

async function report(t) {
  const dir = await mkdtemp(path.join(process.env.AGENT_TEST_TMPDIR ?? tmpdir(), 'change-renderer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(await realpath(dir), 'overview.html');
  async function run(evidence, summary) {
    await writeFile(path.join(dir, 'evidence.json'), JSON.stringify(evidence));
    await writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary));
    return command('python3', ['-B', renderer, dir]);
  }
  async function render(evidence, summary) {
    const result = await run(evidence, summary);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), file);
    return readFile(file, 'utf8');
  }
  return { file, run, render };
}

test('a three-field hosted brief keeps the linked change, rename, discussion, patch and warning', options, async t => {
  const out = await report(t);
  const page = parsePage(await out.render(hosted, brief));
  assert.deepEqual(elements(page, 'a').map(link => [textOf(link), attr(link, 'href')]), [
    ['Open original change', original], ['old.py:9 (LEFT side)', `${original}#comment`], ['old.py → slip.py', changedFile],
  ]);
  assert.equal(textOf(elements(page, 'blockquote')[0]), 'Why remove <old>?');
  assert.equal(textOf(elements(page, 'pre')[0]), hosted.diff);
  assert.match(textOf(elements(page, 'aside')[0]), /Partial diff/);
  assert.equal(byId(page, 'saved-position'), undefined);
});

test('the local page links across flows and to the captured line, with escaped comparisons and collapsed detail', options, async t => {
  const out = await report(t);
  const local = { ...hosted, provider: 'local', url: null, head: null, scope: 'Index and working tree',
    files: [{ oldPath: 'old.py', path: 'slip.py', status: 'R100' }], threads: [], warning: null };
  const tables = [{ headers: ['State', 'Label'], rows: [['Index', '<old>'], ['Working tree', '<new>']] }];
  const html = await out.render(local, { ...brief, flows, tables });
  const page = parsePage(html);
  assert.equal(savedSection(html).href, '#section-1');
  const header = textOf(elements(page, 'header')[0]);
  assert.ok(header.includes(base) && header.includes(local.scope));
  assert.match(header, /working state/i);
  assert.match(textOf(page), /discussions were not collected/);
  assert.deepEqual(elements(page, 'a').map(link => attr(link, 'href')).filter(href => !href.startsWith('#')), [pinned, contract.url]);
  assert.deepEqual(elements(page, 'th').map(textOf), tables[0].headers);
  assert.deepEqual(elements(page, 'td').map(textOf), tables[0].rows.flat());
  const sections = elements(page, 'section');
  assert.deepEqual(sections.map(section => attr(section, 'id')), ['section-1', 'section-2', 'section-3']);
  const index = elements(page, 'nav').find(nav => flows.every(flow => textOf(nav).includes(flow.title)));
  const listed = elements(index, 'a').map(link => attr(link, 'href'));
  for (const section of sections) assert.ok(listed.includes(`#${attr(section, 'id')}`));
  assert.deepEqual(sections.map(section => elements(section, 'a')
    .filter(link => /^(Previous|Next)\b/.test(textOf(link))).map(link => attr(link, 'href'))),
  [['#section-2'], ['#section-1', '#section-3'], ['#section-2']]);
  assert.deepEqual(sections.map(section => elements(section, 'strong').map(textOf)), [['Overview'], ['Write line'], ['OVERVIEW']]);
  assert.match(textOf(sections[1]), /Print slip\s*→\s*Overview\s*→\s*Write line/);
  assert.match(textOf(sections[2]), /Flow 2 of 2 — Section 3 of 3/);
  const source = elements(sections[1], 'a').find(link => textOf(link) === 'Working tree: slip.py:9');
  assert.equal(textOf(byId(page, attr(source, 'href').slice(1))), 'return "<new>"');
  const detail = elements(sections[1], 'details')[0];
  assert.equal(attr(detail, 'open'), undefined);
  assert.match(textOf(detail), /Keep the <brackets>\./);
  const lists = sections.map(section => elements(section, 'ul'));
  assert.deepEqual(lists.map(group => group.length), [0, 1, 0]);
  const [references] = lists[1];
  assert.ok(references.sourceCodeLocation.startOffset >= detail.sourceCodeLocation.endOffset);
  assert.deepEqual(elements(references, 'a').map(link => [textOf(link), attr(link, 'href')]), [[contract.label, contract.url]]);
});

test('a valid bookmark survives an identical render; an invalid target or changed revision starts at Overview', options, async t => {
  const out = await report(t);
  const summary = { ...brief, flows };
  const html = await out.render(hosted, summary);
  const header = textOf(elements(parsePage(html), 'header')[0]);
  assert.ok(header.includes(base) && header.includes(head));
  const bookmark = savedSection(html);
  await writeFile(out.file, bookmark.replaceWith('#section-99'));
  assert.equal(await out.render(hosted, summary), html);
  const resumed = bookmark.replaceWith('#section-3').trimEnd() + '\n';
  await writeFile(out.file, resumed);
  assert.equal(await out.render(hosted, summary), resumed);
  assert.equal(savedSection(await out.render({ ...hosted, head: 'c'.repeat(40) }, summary)).href, '#section-1');
});

test('a replacement is private, leaves an open reader on the old page, and replaces a symlink at the destination', options, async t => {
  const out = await report(t);
  const summary = { ...brief, flows };
  const first = await out.render(hosted, summary);
  const reader = await open(out.file, 'r');
  t.after(() => reader.close());
  const second = await out.render({ ...hosted, title: 'Updated slip' }, summary);
  assert.notEqual(second, first);
  assert.equal(await reader.readFile('utf8'), first);
  const target = path.join(path.dirname(out.file), 'archived.html');
  await rename(out.file, target);
  await symlink(target, out.file);
  assert.equal(await out.render(hosted, summary), first);
  assert.equal(await readFile(target, 'utf8'), second);
  const file = await lstat(out.file);
  assert.ok(file.isFile());
  assert.equal(file.mode & 0o777, 0o600);
});

test('malformed sections, citations and table rows report the invalid input before replacing the page', options, async t => {
  const out = await report(t);
  const before = await out.render(hosted, brief);
  const overview = flows[0].sections[0];
  const flow = section => ({ flows: [{ title: 'Print', sections: [section] }] });
  for (const [extra, reason] of [
    [flow({ ...overview, title: 'Start' }), /sections\[0\].*Overview/],
    [flow({ ...overview, excerpts: {} }), /excerpts.*list/],
    [flow({ ...overview, excerpts: [{ code: 'label', source: 'slip.py:9', url: 'file:///slip.py' }] }), /HTTP\(S\)/],
    [flow({ ...overview, references: {} }), /references.*list/],
    [flow({ ...overview, references: [{ ...contract, label: ' ' }] }), /references\[0\]\.label/],
    [flow({ ...overview, references: [{ ...contract, url: 'file:///contract' }] }), /HTTP\(S\)/],
    [{ tables: [{ headers: ['State', 'Label'], rows: [['Index']] }] }, /rows\[0\].*cell/],
  ]) {
    const result = await out.run(hosted, { ...brief, ...extra });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, reason);
  }
  assert.equal(await readFile(out.file, 'utf8'), before);
});
