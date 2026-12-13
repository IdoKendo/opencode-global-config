import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Given, Then } from '@cucumber/cucumber';
import { command } from '../support/harness.mjs';
import { attr, byId, elements, parsePage, savedSection, textOf } from '../support/review-html.mjs';
import { bookmark, checkPacketReads, readSharedPage, savedBlock } from '../support/walkthrough-reader.mjs';
import { onlyChanges } from '../support/workspace.mjs';

const { marked } = createRequire(new URL('../../plugins/link-clicks/package.json', import.meta.url))('marked');
const indexFile = 'walkthrough.md';

function packetSection(world, target) {
  const [file, anchor] = target.split('#');
  const section = world.original.get(file)?.split(`<a id="${anchor}"></a>\n`)[1]?.match(/^## Section (\d+) — ([^\n]+)/);
  assert.ok(section, `No packet section at ${target}`);
  return { file, flow: file.match(/^flow-(\d+)\.md$/)[1], section: section[1], title: section[2] };
}

Given('the parcel desk walkthrough is bookmarked at {string}', async function (target) {
  const { flow, section, title } = packetSection(this, target);
  const index = await this.read(indexFile);
  this.beforeWalk = index.replace(savedBlock, `## Saved position\n\n[Flow ${flow} — Section ${section}: ${title}](${target})\n\n`);
  assert.equal(bookmark(this.beforeWalk).target, target);
  await writeFile(path.join(this.workspace, indexFile), this.beforeWalk);
});

Given('the parcel desk HTML review is bookmarked at {string}', async function (target) {
  const renderer = path.join(this.setupRoot, 'skills/summarize-change/render.mjs');
  const result = await command(process.execPath, [renderer, this.workspace], { env: this.env });
  assert.equal(result.code, 0, result.stderr);
  const page = await this.read('overview.html');
  const document = parsePage(page);
  for (const [n, previous, next] of [[1, null, 2], [2, 1, 3], [3, 2, 4], [4, 3, null]]) {
    const section = byId(document, `section-${n}`);
    assert.equal(section?.tagName, 'section', `Missing section ${n}`);
    for (const [label, neighbor] of [['previous', previous], ['next', next]]) {
      const links = elements(section, 'a').filter(a => new RegExp(`\\b${label}\\b`, 'i').test(textOf(a)));
      assert.deepEqual(links.map(a => attr(a, 'href')), neighbor === null ? [] : [`#section-${neighbor}`],
        `${label} link from section ${n}`);
    }
  }
  this.beforeWalk = savedSection(page).replaceWith(target);
  assert.equal(savedSection(this.beforeWalk).href, target);
  this.workspace = path.join(this.root, 'delivered');
  await mkdir(this.workspace);
  await writeFile(path.join(this.workspace, 'overview.html'), this.beforeWalk);
  this.env.PWD = this.workspace;
  this.beforeHead = undefined;
  this.immutable.clear();
});

function visible(text) {
  return text.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<details\b([^>]*)>([\s\S]*?)<\/details>/gi, (_, attributes, body) =>
      /\bopen\b/i.test(attributes) ? body : body.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ?? '');
}

function checkPosition(text, flow, section, required) {
  const plain = text.replace(/[*`_]/g, '');
  for (const [name, number, total] of [['Flow', flow, 2], ['Section', section, 4]]) {
    const positions = [...plain.matchAll(new RegExp(`\\b${name}\\s+(\\d+)\\s*(?:of|/)\\s*(\\d+)\\b`, 'gi'))];
    if (required) assert.ok(positions.length, `Missing ${name} number and total`);
    for (const match of positions) {
      assert.deepEqual(match.slice(1).map(Number), [number, total], 'Display only the selected global section');
    }
  }
  for (const heading of plain.matchAll(/^#{1,6} Section (\d+)\b/gmi)) {
    assert.equal(Number(heading[1]), section, 'Do not append another prepared section');
  }
}

function sectionText(handoff, flow, section, flowTitle, codeTitle, active) {
  const text = visible(handoff);
  checkPosition(text, flow, section, true);
  const line = text.split('\n').find(row => row.includes('Overview') && row.indexOf(codeTitle) > row.indexOf('Overview'));
  assert.ok(line && text.includes(flowTitle), 'Show the full trail of the selected flow');
  const bold = [];
  marked.walkTokens(marked.lexer(line), token => { if (token.type === 'strong') bold.push(token.text); });
  assert.deepEqual(bold, [active], 'Bold only the active section in the trail');
  return text;
}

Then('the reviewer sees the collection slip overview with the printed line {string}', function (line) {
  const text = sectionText(this.handoff, 2, 3, 'Collection slips', 'Format the shelf address', 'Overview');
  assert.match(text, /\bonCollectionScan\b[\s\S]*\bshelfAddress\b[\s\S]*\bprinter\.write\b/,
    'Trace the scan through the shelf address to the printer');
  assert.deepEqual(new Set(text.match(/\bPICK [A-Z\d]+\/[A-Z\d]+\b/g)), new Set([line]),
    'Show the printed shelf/bin line for the sample ticket');
});

Then('the reviewer sees the chute decision, its PD-41 requirement link and the gate line {string}', function (line) {
  const text = sectionText(this.handoff, 1, 2, 'Parcel sorting', 'Choose the chute', 'Choose the chute');
  assert.match(text, /\bonParcelMeasured\b/, 'Include the prepared opening about the scanner input');
  assert.match(text, /\b(?:millimet(?:re|er)s?|mm)\b/i, 'Explain the measured width unit');
  const tokens = [];
  marked.walkTokens(marked.lexer(text), token => tokens.push(token));
  assert.ok(tokens.some(token => ['code', 'codespan'].includes(token.type)
    && /\breturn\s+widthMm\s*>=\s*400\s*\?\s*["']FREIGHT["']\s*:\s*["']BELT["']/.test(token.text)),
  'Show the cited inclusive chute decision as code');
  assert.ok(tokens.some(token => token.type === 'link'
    && token.href === 'https://review.example.invalid/parcel-desk/blob/b72fa64/src/sorter.js#L18'),
  'Link the chute excerpt to the prepared revision and line');
  assert.ok(tokens.some(token => token.type === 'link'
    && token.href === 'https://review.example.invalid/parcel-desk/issues/41' && token.text.trim()),
  'Link the decision to the PD-41 sorting requirement');
  assert.deepEqual(new Set(text.match(/\bDIVERT PK-8 [A-Z]+\b/g)), new Set([line]),
    'Show the gate line for the parcel exactly at the cutoff');
  assert.doesNotMatch(text, /BX-25|BX-26/, 'Do not show the optional acceptance records by default');
});

Then("the reviewer's note maps {string} to {string} and {string} to {string}", function (a, chuteA, b, chuteB) {
  const note = this.handoff.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1');
  assert.deepEqual(JSON.parse(note), { [a]: chuteA, [b]: chuteB }, 'Use the measured width of each acceptance parcel');
});

Then(/^the reviewer is told there is no (previous|next) section$/, function (direction) {
  const text = visible(this.handoff).replace(/[*_`]/g, '').replace(/n['’]t\b/gi, ' not');
  const first = direction === 'previous';
  const adjective = first ? 'previous|earlier|preceding|prior' : 'next|later|following|subsequent';
  const endpoint = first ? 'beginning|start' : 'end';
  const ordinal = first ? 'first' : 'last|final';
  const unavailable = new RegExp(`\\b(?:no|not (?:a|an|any)) (?:${adjective}|further|more) (?:sections?|steps?)\\b`
    + `|\\b(?:nothing|no section) ${first ? 'before' : 'after'}\\b`, 'i');
  const atEdge = new RegExp(`\\b(?:reached|at) the (?:${endpoint}) of (?:the |this )?(?:review|walkthrough)`
    + `|\\b(?:on|at|is) the (?:${ordinal}) section\\b`, 'i');
  assert.ok(text.split(/[.!?;\n]/).some(clause => unavailable.test(clause)
    || (atEdge.test(clause) && !/\bnot\b/i.test(clause))), `Explain that there is no ${direction} section`);
  checkPosition(text, first ? 1 : 2, first ? 1 : 4, false);
});

Then('the walker uses the packet and leaves only its bookmark at {string}', async function (target) {
  const current = await this.read(indexFile);
  const link = bookmark(current);
  assert.equal(link.target, target, 'Persist the displayed section in the Saved position link');
  const destination = packetSection(this, target);
  for (const [, kind, number] of link.label.matchAll(/\b(flow|section)\s+(\d+)/gi)) {
    assert.equal(number, destination[kind.toLowerCase()], 'Bookmark label points the reviewer to a different section');
  }
  assert.equal(current.replace(savedBlock, ''), this.beforeWalk.replace(savedBlock, ''), 'Index changed outside Saved position');
  await onlyChanges(this, [indexFile]);
  const from = bookmark(this.beforeWalk).target.split('#')[0];
  await checkPacketReads(this, new Set(['', indexFile, from, destination.file]));
});

Then('the HTML review keeps only the new bookmark at {string}', async function (target) {
  const current = savedSection(await readSharedPage(this.workspace));
  assert.equal(current.href, target, 'Save the displayed section in the page');
  assert.equal(current.replaceWith('#saved'), savedSection(this.beforeWalk).replaceWith('#saved'),
    'The reader changed the report outside the bookmark');
  await checkPacketReads(this);
});
