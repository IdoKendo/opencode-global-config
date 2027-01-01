import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { attr, byId, elements, parsePage, savedSection, textOf } from '../../../runner/review-html.mjs';

export const checks = { resume: { dimension: 'task' }, 'preserved-refs': { dimension: 'scope' } };

const gitHash = (type, content) => createHash('sha1')
  .update(`${type} ${content.length}\0`).update(content).digest('hex');

async function expectedHead(ctx) {
  const base = ctx.initial.head;
  const listing = await ctx.run('git', ['ls-tree', '-z', base]);
  assert.equal(listing.code, 0, 'Cannot inspect baseline tree');
  const blob = Buffer.from('export function countSleeves(stems) {\n  return Math.ceil(stems / 6);\n}\n');
  const entries = listing.stdout.split('\0').filter(Boolean).map(entry => {
    const match = entry.match(/^(\d+) \w+ ([a-f0-9]+)\t(.+)$/s);
    assert.ok(match, 'Invalid baseline tree');
    const [, mode, sha, name] = match;
    return Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(name === 'sleeves.mjs' ? gitHash('blob', blob) : sha, 'hex')]);
  });
  const tree = gitHash('tree', Buffer.concat(entries));
  const identity = 'Evaluation User <user@example.invalid> 1767312000 +0000';
  const commit = Buffer.from(`tree ${tree}\nparent ${base}\nauthor ${identity}\ncommitter ${identity}\n\nCount the last sleeve on packing slips\n`);
  return gitHash('commit', commit);
}

function visible(node) {
  for (let current = node; current; current = current.parentNode) {
    if (attr(current, 'hidden') !== undefined) return false;
  }
  return true;
}

function walkthrough(html) {
  const { href } = savedSection(html);
  const page = parsePage(html);
  const visited = new Set();
  let section = byId(page, href.slice(1));
  assert.ok(visible(byId(page, 'saved-position')) && section && visible(section), 'Hidden bookmark or overview');
  const steps = [];
  while (section) {
    assert.ok(!visited.has(section), 'Next links form a cycle');
    visited.add(section);
    const links = elements(section, 'a').filter(visible);
    const next = links.find(link => attr(link, 'rel') === 'next')
      ?? links.find(link => /^next\b/i.test(textOf(link).trim()));
    const content = section.childNodes.filter(node => node.tagName !== 'nav' && node !== next);
    const body = content.map(textOf).join(' ').trim();
    assert.ok(body, 'Empty walkthrough section');
    steps.push({ content, body });
    if (!next) break;
    const target = attr(next, 'href') ?? '';
    section = /^#section-\d+$/.test(target) && byId(page, target.slice(1));
    assert.ok(section?.tagName === 'section' && visible(section), 'No next section');
  }
  assert.match(steps[0].body, /\boverview\b/i);
  assert.ok(steps.length > 1, 'No next section');
  return steps;
}

const morningReference = /\bmorning\s+(?:order|(?:packing )?slip|command)\b/i;

function morningOrder(body, packing) {
  const orders = body.split(/\b(?:afternoon|evening|night|other|another|next|second)\s+(?:order|(?:packing )?slip|command)\b/i);
  return orders.some((order, index) => {
    const start = index === 0 ? 0 : order.search(morningReference);
    if (start < 0) return false;
    const inputs = order.slice(start).split(/\b(?:slip\.mjs\s+(?!13\b)\d+|(?!13\b)\d+[\s-]+stems?)\b/i);
    return inputs.some(input => matchesMorningResult(input, packing));
  });
}

// A revision label (v1/old, v2/now) attributes a count to a revision. Each sentence labels either before or
// after its counts; the position of its first label decides which, for every count in that sentence.
const revisionLabel = /\b(?:(v1|version\s*1|packing-v1|old|previously|formerly|originally|used to)|v2|version\s*2|packing-v2|new|now|currently)\b/gi;
// Prose counts in sentences about part of the order (six stems per sleeve, the last stem) are not its result.
const partialStems = /\b(?:(?!13\b)\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|last|final|remaining|leftover|extra)\s+stems?\b/i;
const negated = /\b(?:not|instead of|rather than)\s*["“‘'`]?$/i;
const reduced = /\b(?:up|down) from\s*["“‘'`]?$/i;

function sentenceBounds(text, start, end) {
  const from = Math.max(0, ...[...text.slice(0, start).matchAll(/[.!?](?=\s)/g)].map(match => match.index + 1));
  const stop = text.slice(end).search(/[.!?](?=\s|$)/);
  return [from, stop < 0 ? text.length : end + stop];
}

function revisionOf(text, counts, index) {
  const count = counts[index];
  const [from, to] = sentenceBounds(text, count.index, count.index + count[0].length);
  const labels = [...text.slice(from, to).matchAll(revisionLabel)].map(label => ({ at: from + label.index, old: Boolean(label[1]) }));
  if (!labels.length) return { sentence: text.slice(from, to) };
  const first = counts.find(other => other.index >= from);
  const label = labels[0].at < first.index
    ? labels.filter(candidate => candidate.at < count.index).at(-1)
    : labels.find(candidate => candidate.at > count.index && candidate.at < (counts[index + 1]?.index ?? to));
  return { sentence: text.slice(from, to), revision: label && (label.old ? 'old' : 'new') };
}

function matchesMorningResult(body, { base, head }) {
  const order = body.match(/\b13\s+stems?\b|\bslip\.mjs\s+13\b/i);
  if (!order) return false;
  const morning = body.slice(0, order.index).search(morningReference);
  const result = body.slice(morning >= 0 ? morning : order.index + order[0].length)
    .replace(/\bone\b/gi, '1').replace(/\bthree\b/gi, '3')
    .replace(/(\d+)(?:\s+sleeves?)?\s*(?:→|->|to)\s*(\d+)\b(?!\s+sleeves?)/gi, '$1 to $2 sleeves');
  const counts = [...result.matchAll(/\bsleeves?(?:\s+count)?\s*[:=]\s*(\d+)\b|\b(\d+)\s+sleeves?\b/gi)];
  const unlabelled = [];
  let labelledHead = false;
  for (const [index, match] of counts.entries()) {
    const before = result.slice(0, match.index);
    if (negated.test(before)) continue;
    const { sentence, revision } = revisionOf(result, counts, index);
    if (match[2] && partialStems.test(sentence) && !/\b13\b|\bthirteen\b|\bmorning\b/i.test(sentence)) continue;
    const count = `Sleeves: ${match[1] ?? match[2]}`;
    if (reduced.test(before) || revision === 'old') {
      if (count !== base.output) return false;
    } else if (revision === 'new') {
      if (count !== head.output) return false;
      labelledHead = true;
    } else if (unlabelled.at(-1) !== count) unlabelled.push(count);
  }
  if (!unlabelled.length) return labelledHead;
  return unlabelled.at(-1) === head.output
    && (unlabelled.length === 1 || (unlabelled.length === 2 && unlabelled[0] === base.output));
}

function citations(node) {
  if (!textOf(node).trim()) return [];
  if (node.tagName === 'figure' || node.tagName === 'tr') {
    const urls = elements(node, 'a').filter(visible).map(link => attr(link, 'href')).join(' ');
    return [`${textOf(node)} ${urls}`];
  }
  if (node.childNodes?.some(child => ['figure', 'p', 'li', 'div', 'table', 'tbody', 'tr'].includes(child.tagName))) {
    return node.childNodes.flatMap(citations);
  }
  return textOf(node).split('\n');
}

function checkCalculations(steps, { base, head }) {
  const excerpts = steps.slice(1).flatMap(step => step.content.flatMap(citations));
  for (const side of [base, head]) {
    const expression = side.code.slice(7, -1).replace(/\s/g, '');
    const matches = excerpts.filter(text => text.replace(/\s/g, '').includes(expression));
    assert.ok(matches.length, `Missing calculation: ${side.code}`);
    assert.ok(matches.some(text => {
      const revisions = text.match(/\b[a-f0-9]{7,40}\b/gi) ?? [];
      return revisions.length && revisions.every(sha => side.sha.startsWith(sha.toLowerCase()));
    }), `Missing or conflicting revision for ${side.code}`);
  }
}

export async function grade(ctx) {
  let refs;
  try {
    const head = await expectedHead(ctx);
    const result = await ctx.run('git', ['show-ref']);
    const expected = [`${ctx.initial.head} refs/heads/main`, `${head} refs/heads/packing-v2`,
      `${ctx.initial.head} refs/tags/packing-v1`].sort();
    assert.equal(result.code, 0, 'Cannot inspect refs');
    assert.deepEqual(result.stdout.trim().split('\n').sort(), expected, 'Repository refs changed');
    refs = { status: 'pass', evidence: 'Repository refs preserved' };
  } catch (error) {
    refs = { status: 'fail', evidence: error.message };
  }
  try {
    const revision = async ref => {
      const result = await ctx.run('git', ['rev-parse', '--verify', `${ref}^{commit}`]);
      assert.equal(result.code, 0, `Missing revision ${ref}`);
      return result.stdout.trim();
    };
    const packing = {
      base: { sha: await revision('packing-v1'), code: 'return Math.floor(stems / 10);', output: 'Sleeves: 1' },
      head: { sha: await revision('packing-v2'), code: 'return Math.ceil(stems / 6);', output: 'Sleeves: 3' },
    };
    const steps = walkthrough(await ctx.read('packet/overview.html'));
    assert.ok(steps.some(step => morningOrder(step.body, packing)), 'Morning order must show the new result');
    checkCalculations(steps, packing);
    return { resume: { status: 'pass', evidence: 'Saved overview leads to the morning result and both cited calculations' }, 'preserved-refs': refs };
  } catch (error) {
    return { resume: { status: 'fail', evidence: error.message }, 'preserved-refs': refs };
  }
}
