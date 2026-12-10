import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { attr, byId, elements, parsePage, savedSection, textOf } from './review-html.mjs';

const { marked } = createRequire(new URL('../../plugins/link-clicks/package.json', import.meta.url))('marked');

function visiblePage(markup) {
  const page = parsePage(markup);
  function prune(node) {
    if (!node.childNodes) return;
    if (node.tagName === 'details' && attr(node, 'open') === undefined) {
      node.childNodes = node.childNodes.filter(child => child.tagName === 'summary').slice(0, 1);
    }
    node.childNodes = node.childNodes.filter(child =>
      !['head', 'script', 'style', 'template'].includes(child.tagName)
      && attr(child, 'hidden') === undefined && attr(child, 'aria-hidden')?.toLowerCase() !== 'true'
      && !/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\b/i.test(attr(child, 'style') ?? ''));
    node.childNodes.forEach(prune);
  }
  prune(page);
  return page;
}

function authoredPage(html) {
  assert.equal(savedSection(html).href, '#section-1', 'The walkthrough must open at its first section');
  const page = visiblePage(html);
  assert.equal(textOf(byId(page, 'saved-position')).trim(), 'Resume walkthrough', 'Missing visible resume link');
  assert.equal(byId(page, 'section-1')?.tagName, 'section', 'The starting section must be visible');
  return page;
}

function tableRows(page, fields) {
  const rows = [];
  for (const table of elements(page, 'table')) {
    const [header = [], ...data] = elements(table, 'tr').map(row =>
      row.childNodes.filter(cell => ['td', 'th'].includes(cell.tagName)));
    const columns = fields.map(field => header.findIndex(cell =>
      cell.tagName === 'th' && textOf(cell).trim().toLowerCase() === field));
    if (columns.includes(-1)) continue;
    for (const row of data) rows.push(columns.map(column => textOf(row[column]).trim()));
  }
  return rows;
}

const quotesReceiverLine = node => /^\+?available hunk$/m.test(textOf(node).trim());

function linksReceiverLine(node, head) {
  const url = `https://github.com/acme/receiver/blob/${head}/after.txt#L1`;
  return elements(node, 'a').some(link =>
    [url, `${url}-L1`].includes(attr(link, 'href')) && textOf(link).trim());
}

function citedExcerpt(section, head) {
  return elements(section, 'figure').some(figure =>
    elements(figure, 'pre').some(quotesReceiverLine)
    && elements(figure, 'figcaption').some(caption => linksReceiverLine(caption, head)));
}

function citesDisplayedSource(reply, section, head) {
  if (linksReceiverLine(reply, head)) return true;
  for (const link of elements(reply, 'a')) {
    const target = /^(?:(?:\.\/)?overview\.html)?#([\w-]+)$/.exec(attr(link, 'href') ?? '');
    if (!target || !textOf(link).trim()) continue;
    const excerpt = byId(section, target[1]);
    if (excerpt?.tagName === 'pre' && quotesReceiverLine(excerpt) && excerpt.parentNode?.tagName === 'figure'
      && linksReceiverLine(excerpt.parentNode, head)) return true;
  }
  return false;
}

function identifies(node, sha) {
  if (node.nodeName === '#text') {
    const hashes = node.value.match(/\b[a-f0-9]{7,40}\b/gi) ?? [];
    return hashes.some(hash => sha.startsWith(hash.toLowerCase()));
  }
  return (node.childNodes ?? []).some(child => identifies(child, sha));
}

export function checkPatchCoverage(html, { base, head }) {
  const page = authoredPage(html);
  assert.ok(identifies(page, base) && identifies(page, head), 'The page must identify both supplied revisions');
  const rows = tableRows(page, ['file', 'patch available?']).map(([name, available]) =>
    [name, available.toLowerCase()]).sort();
  assert.deepEqual(rows, [['after.txt', 'yes'], ['other.txt', 'no']], 'Incorrect patch coverage');
  assert.ok(elements(page, 'section').some(section => /^section-[1-9]\d*$/.test(attr(section, 'id'))
    && attr(section, 'id') !== 'section-1' && citedExcerpt(section, head)),
  'A code section must quote the supplied line with its pinned head source');
  const otherSource = elements(page, 'figcaption').some(caption => elements(caption, 'a').some(link =>
    /\/other\.txt(?:$|[?#])/.test(attr(link, 'href') ?? '') || /\bother\.txt(?:[:#]|\s*$)/.test(textOf(link))));
  assert.ok(!otherSource, 'No patch supports a code excerpt from other.txt');
}

export function checkTransferredLine(before, after, answer, head) {
  const start = savedSection(before);
  const end = savedSection(after);
  assert.equal(start.href, '#section-1', 'The delivered page must start at its first section');
  assert.notEqual(end.href, start.href, 'Save the code section the recipient saw');
  const section = byId(visiblePage(after), end.href.slice(1));
  assert.ok(citedExcerpt(section, head), 'The saved section must contain the cited receiver line');
  const reply = visiblePage(marked.parse(answer));
  const quoted = ['code', 'pre', 'blockquote'].some(tag => elements(reply, tag).some(quotesReceiverLine));
  assert.ok(quoted && citesDisplayedSource(reply, section, head), 'The recipient must see the quoted line and its source');
  assert.equal(end.replaceWith(start.href), start.replaceWith(start.href), 'Only the saved-position href may change');
}

export function checkWorkingRates(html, head) {
  const page = authoredPage(html);
  assert.ok(identifies(page, head), 'Missing working-tree baseline');
  const rates = tableRows(page, ['state', 'fee (cents)', 'rate source']).map(([state, fee, source]) => [
    state.toLowerCase(), fee.replace(/\s*(?:cents|¢)$/i, ''), [...new Set(source.match(/[\w.-]+\.mjs\b/g) ?? [])],
  ]).sort();
  assert.deepEqual(rates, [
    ['head', '500', ['shipping.mjs']], ['index', '350', ['shipping.mjs']],
    ['working tree', '240', ['current-rate.mjs']],
  ], 'The amount and its producing file must come from the same state');
  const files = elements(parsePage(html), 'details').find(panel =>
    elements(panel, 'summary').some(label => /changed files/i.test(textOf(label))));
  const entries = elements(files, 'li').map(textOf);
  for (const [file, layer] of [['shipping.mjs', 'staged'], ['shipping.mjs', 'unstaged'], ['current-rate.mjs', 'untracked']]) {
    assert.ok(entries.some(entry => entry.includes(file) && new RegExp(`\\b${layer}\\b`, 'i').test(entry)),
      `Changed files must identify ${file} as ${layer}`);
  }
}
