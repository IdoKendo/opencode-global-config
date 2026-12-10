import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { responseLinks } from '../../plugins/link-clicks/links.ts';
import { reviewState } from './review-change-assertions.mjs';
import { attr, byId, elements, parsePage, textOf } from './review-html.mjs';

const remote = 'https://github.com/example/florist-packing';
const source = 'sleeves.mjs';
const report = 'packet/overview.html';

async function floristState(world) {
  const state = await reviewState(world);
  for (const file of state.files.keys()) if (file.startsWith('packet/')) state.files.delete(file);
  state.status = state.status.split('\n').filter(line => !line.startsWith('?? packet/')).join('\n');
  return state;
}

export async function preparePackingReview(world) {
  async function printed() {
    const run = await world.run('node slip.mjs 13');
    assert.equal(run.code, 0, run.stderr);
    return run.stdout.trimEnd();
  }
  async function revision() {
    const sha = await world.git(['rev-parse', 'HEAD']);
    const blob = await world.git(['show', `${sha}:${source}`]);
    const lines = blob.split('\n');
    const index = lines.findIndex(line => line.trimStart().startsWith('return '));
    assert.ok(index >= 0, 'Missing calculation in fixture');
    return { sha, blob, line: index + 1, code: lines[index].trim(), output: await printed() };
  }
  const base = await revision();
  const setCalculation = async expression => writeFile(path.join(world.workspace, source),
    base.blob.replace(base.code, `return ${expression};`) + '\n');
  await world.git(['remote', 'add', 'origin', `${remote}.git`]);
  await world.git(['tag', 'packing-v1']);
  await world.git(['switch', '--quiet', '-c', 'packing-v2']);
  await setCalculation('Math.ceil(stems / 6)');
  await world.git(['add', source]);
  await world.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Count the last sleeve on packing slips']);
  const head = await revision();
  await world.git(['switch', '--quiet', '-']);
  await setCalculation('Math.ceil(stems / 9)');
  await world.git(['add', source]);
  world.immutable.get(source).text = await world.read(source);
  world.packing = { base, head, checkoutOutput: await printed(), before: await floristState(world) };
  return world.packing;
}

export async function checkFloristState(world) {
  assert.deepEqual(await floristState(world), world.packing.before, 'Writing the packet changed the florist repository');
}

function visible(node) {
  for (let current = node; current; current = current.parentNode) {
    if (attr(current, 'hidden') !== undefined) return false;
  }
  return true;
}

const links = node => elements(node, 'a').filter(link => visible(link) && attr(link, 'href') && textOf(link).trim());
const hashes = text => text.match(/\b[0-9a-f]{7,64}\b/gi) ?? [];

function prose(node, omit = []) {
  if (omit.includes(node) || attr(node, 'hidden') !== undefined || ['nav', 'figure', 'pre'].includes(node.tagName)) return [];
  if (['p', 'li', 'blockquote', 'td', 'dd'].includes(node.tagName)) return [textOf(node).trim()];
  return (node.childNodes ?? []).flatMap(child => prose(child, omit));
}

async function handoffLinksPage(world, page) {
  const filename = await realpath(path.join(world.workspace, report));
  const cwd = pathToFileURL(world.workspace + path.sep);
  for (const { href } of responseLinks({ content: [{ type: 'text', text: world.handoff }] })) {
    const url = URL.parse(href, cwd);
    if (url?.protocol === 'file:' && !url.host && (!url.hash || byId(page, url.hash.slice(1)))
        && await realpath(url).catch(() => undefined) === filename) return true;
  }
  return false;
}

export async function openPacket(world) {
  const page = parsePage(await world.read(report));
  assert.ok(await handoffLinksPage(world, page), `The handoff must link the delivered ${report}`);
  const anchors = links(page);
  const saved = anchors.filter(link => attr(link, 'id') === 'saved-position');
  assert.deepEqual(saved.map(link => attr(link, 'href')), ['#section-1'], 'The saved link must open the first Overview');
  const sections = elements(page, 'section').filter(node => visible(node) && /^section-\d+$/.test(attr(node, 'id')));
  assert.ok(sections.length > 1, 'The page needs both an Overview and an anchored code section');
  const inSections = new Set(sections.flatMap(links));
  const listing = anchors.filter(link => link !== saved[0] && !inSections.has(link)).map(link => attr(link, 'href'));
  for (const [i, section] of sections.entries()) {
    const id = `section-${i + 1}`;
    assert.ok(byId(page, id) === section, `Expected section anchor ${id} in reading order`);
    const titles = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].flatMap(tag => elements(section, tag)).filter(visible).map(textOf);
    assert.ok(titles.some(title => i === 0 ? /\boverview\b/i.test(title) : title.trim()), `Missing heading at #${id}`);
    assert.ok(listing.includes(`#${id}`), `Flow index does not link #${id}`);
  }
  for (const link of anchors) {
    const href = attr(link, 'href');
    if (href.startsWith('#')) assert.ok(byId(page, href.slice(1)), `Unresolved ${href}`);
  }
  const summary = prose(page, [...sections, ...elements(page, 'details')]);
  assert.ok(summary.some(line => /\bsleeves?\b/i.test(line) && /count|round|reserv|partial|fill|last|extra|stem|need/i.test(line)),
    'Missing a summary of the sleeve-count change outside the walkthrough');
  const recorded = hashes([...summary, ...listing].join(' '));
  for (const { sha } of [world.packing.base, world.packing.head]) {
    assert.ok(recorded.some(hash => sha.startsWith(hash.toLowerCase())), `Page does not identify revision ${sha}`);
  }
  return { page, sections };
}

export function checkPackingTrace({ sections }, { head }) {
  const overview = prose(sections[0]).flatMap(block => block.split('\n'))
    .filter(line => !/\bbreadcrumbs?\s*:|\boverview\s*(?:→|›|»|->|>)/i.test(line)).join('\n');
  assert.match(overview, /\b(?:node\s+(?:\.\/)?slip\.mjs|command[- ]line|CLI|process\.argv|terminal command)\b/i,
    'Missing command-line trigger');
  const marker = /\b(?:execution (?:trace|path)|call (?:chain|sequence)|trace\s*:)/i.exec(overview);
  const trace = marker ? overview.slice(marker.index + marker[0].length) : overview;
  const steps = trace.match(/\b(?:packOrder|countSleeves|writePackingSlip)\b/g) ?? [];
  assert.deepEqual([...new Set(steps)], ['packOrder', 'countSleeves', 'writePackingSlip'],
    'Start at packOrder and follow the calculation to its consumer in execution order');
  assert.match(trace.slice(trace.indexOf('writePackingSlip')), /\b(?:stdout|standard output|console|terminal|Sleeves\s*:)/i,
    'Trace ends before the printed output');
  const count = head.output.split(': ')[1];
  const output = new RegExp(`\\b(?:Sleeves\\s*:\\s*${count}|${count}[ -]+sleeves|three sleeves)\\b`, 'i');
  const otherOrder = /\b(?:(?:other|different|another) order|\d+[- ]stem order|for \d+ stems|slip\.mjs\s+\d+)\b/i;
  const matchesOrder = sections.some(section => {
    let morning = false;
    let revised = true;
    for (const fact of prose(section).flatMap(block => block.split(/[.!?;]\s+|\n+/))) {
      if (/\b(?:13|thirteen)\b/i.test(fact)) morning = true;
      else if (otherOrder.test(fact)) morning = false;
      if (/\b(?:packing-v2|head|new|revised|now|after)\b/i.test(fact)) revised = true;
      else if (/\b(?:packing-v1|base|staged|checkout|working tree)\b/i.test(fact)) revised = false;
      if (morning && revised && output.test(fact)) return true;
    }
    return false;
  });
  assert.ok(matchesOrder, `The morning order prints ${head.output}`);
}

function citesPackingRequest(page, partial) {
  const location = /(?<![\w.#/-])(?:\.\.?\/)?packing-request\.md(?:[:#]L?(\d+)(?:\s*[-–]\s*L?(\d+))?)?(?![\w:#/-]|\.\w)/i;
  function citedInText(node, inProse = false) {
    if (attr(node, 'hidden') !== undefined
        || ['a', 'head', 'nav', 'figure', 'pre', 'script', 'style', 'template'].includes(node.tagName)) return false;
    if (node.nodeName === '#text') return inProse && location.test(node.value);
    const block = inProse || ['p', 'li', 'blockquote', 'td', 'dd'].includes(node.tagName);
    return (node.childNodes ?? []).some(child => citedInText(child, block));
  }
  if (citedInText(page)) return true;

  const fixture = new URL('../fixtures/summarize-change/florist-packing/packing-request.md', import.meta.url);
  const note = readFileSync(fixture, 'utf8').trimEnd().split('\n');
  return links(page).some(link => {
    const href = attr(link, 'href');
    if (!href.startsWith('#')) return /(?:^|\/)packing-request\.md$/.test(href.split(/[?#]/, 1)[0]);
    const label = location.exec(textOf(link));
    const target = byId(page, href.slice(1));
    if (!label || !['pre', 'code', 'figure'].includes(target?.tagName)) return false;
    const first = Number(label[1] ?? 1);
    const last = Number(label[2] ?? label[1] ?? note.length);
    if (first < 1 || first > last || last > note.length) return false;
    const lines = `\n${note.slice(first - 1, last).join('\n')}\n`;
    return elements(target, 'code').some(code => {
      const quote = textOf(code).trim();
      return visible(code) && partial.test(quote) && lines.includes(`\n${quote}\n`);
    });
  });
}

export function checkCapacityGap({ page }) {
  const explanation = prose(page);
  const partial = /round\w*\s+up|(?:part(?:ly|ial\w*)?[- ](?:fill\w*\s+)?|incomplete[- ])(?:sleeve|bundle)|remainder|leftover|remaining stems|not full|don.t fill/i;
  assert.ok(citesPackingRequest(page, partial), 'Missing the packing request source');
  assert.match(explanation.join(' '), partial, 'Missing the request to count a part-filled sleeve');
  const question = /^(?:(?:open )?question:\s*)?(?:does|did|do|is|are|has|have|can|could|should|would|will)\b[^?]*\?$/i;
  const statements = explanation.flatMap(paragraph => paragraph.split(/(?<=[.!?;])\s+/))
    .filter(claim => !question.test(claim.trim()));
  const claims = statements.flatMap(statement => statement.split(/(?:,\s*|\s+)(?:but|yet|however|despite|although|even though)\s+/i));
  const capacity = /capacit|stems? (?:per|in (?:a|each)) sleeve|(?:six|6)[- ]stem|(?:why|whether) (?:six|6)|(?:supplier|purchasing)(?:['’]s)? card/i;
  const unknown = /\b(?:no|not|missing|absent|without|unavailable|unknown|unspecified|undocumented|unclear|unverified|cannot|can.t|doesn.t|isn.t|wasn.t|neither)\b/i;
  const assertsSix = /\b(?:approve[ds]?|requires?|specified?|mandates?|confirms?)\s+(?:(?:a |the )?(?:capacity|limit) (?:of |at ))?(?:six|6)\b|\b(?:six|6)[ -]stems?[^.;]{0,25}\bis (?:approved|required|specified)/i;
  assert.ok(claims.some(claim => capacity.test(claim) && unknown.test(claim)),
    'Missing uncertainty about the approved sleeve capacity');
  assert.ok(!claims.some(claim => assertsSix.test(claim) && !unknown.test(claim)),
    'The request does not approve six stems per sleeve');
}

function quotesCalculation(code, side) {
  const excerpt = textOf(code).trim().split('\n').map(line => line.trim().replace(/^(?:[-+]|\d+\s*[:|])\s*/, '')).join('\n');
  const expression = side.code.replace(/^return\s+|;$/g, '');
  const fileText = side.blob.split('\n').map(line => line.trim()).join('\n');
  return visible(code) && excerpt.includes(expression) && fileText.includes(excerpt);
}

function coversLine(side, start, end = start) {
  const first = Number(start);
  const last = Number(end);
  return first >= 1 && first <= side.line && side.line <= last && last <= side.blob.split('\n').length;
}

function sourceMatches(page, link, side, ref) {
  const href = attr(link, 'href');
  const label = textOf(link);
  const revisions = hashes(label);
  const names = label.match(/\bpacking-v\d+\b/g) ?? [];
  const files = label.match(/[\w./-]+\.mjs\b/g) ?? [];
  const lines = /(?:\.mjs\s*[:#]\s*L?|\blines?\s+|\bL)(\d+)(?:\s*[-–]\s*L?(\d+))?\b/i.exec(label);
  const opposite = ref === 'packing-v1' ? /\b(?:head|new|after|updated|added)\b/i : /\b(?:base|old|before|removed|deleted)\b/i;
  const wrongRevision = opposite.test(label) || names.some(name => name !== ref)
    || revisions.some(hash => !side.sha.startsWith(hash.toLowerCase()));
  const wrongLocation = files.some(file => file.replace(/^\.\//, '') !== source) || (lines && !coversLine(side, lines[1], lines[2]));
  if (wrongRevision || wrongLocation) return false;
  const prefix = `${remote}/blob/`;
  if (href.startsWith(prefix)) {
    const pinned = /^([a-f0-9]{7,64})\/sleeves\.mjs#L(\d+)(?:-L?(\d+))?$/.exec(href.slice(prefix.length));
    return pinned && side.sha.startsWith(pinned[1]) && coversLine(side, pinned[2], pinned[3]);
  }
  if (!href.startsWith('#') || !(revisions.length || names.length) || !files.length || !lines) return false;
  const captured = elements(byId(page, href.slice(1)), 'code');
  return captured.length === 1 && quotesCalculation(captured[0], side);
}

export function checkPackingSources({ page, sections }, packing) {
  const figures = sections.slice(1).flatMap(section => elements(section, 'figure'));
  for (const [role, ref] of [['base', 'packing-v1'], ['head', 'packing-v2']]) {
    const side = packing[role];
    const cited = figures.some(figure => elements(figure, 'code').some(code => quotesCalculation(code, side))
      && links(figure).some(link => sourceMatches(page, link, side, ref)));
    assert.ok(cited, `Missing actual ${role} calculation with its matching ${source}:${side.line} source`);
  }
}
