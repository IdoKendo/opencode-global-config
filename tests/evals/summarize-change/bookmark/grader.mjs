import assert from 'node:assert/strict';
import { preparePackingReview, checkFloristState } from './walkthrough-authoring.mjs';
import { attr, byId, elements, parsePage, savedSection, textOf } from '../../../runner/review-html.mjs';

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
  assert.ok(visible(byId(page, 'saved-position')) && visible(section), 'Hidden bookmark or overview');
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
    // After a different order, resume only when the text returns to the morning order.
    const start = index === 0 ? 0 : order.search(morningReference);
    if (start < 0) return false;
    const inputs = order.slice(start).split(/\b(?:slip\.mjs\s+(?!13\b)\d+|(?!13\b)\d+[\s-]+stems?)\b/i);
    return inputs.some(input => matchesMorningResult(input, packing));
  });
}

function matchesMorningResult(body, { base, head }) {
  const order = body.match(/\b13\s+stems?\b|\bslip\.mjs\s+13\b/i);
  if (!order) return false;
  const morning = body.slice(0, order.index).search(morningReference);
  const result = body.slice(morning >= 0 ? morning : order.index + order[0].length)
    .replace(/\bone\b/gi, '1').replace(/\bthree\b/gi, '3')
    .replace(/(\d+)(?:\s+sleeves?)?\s*(?:→|->|to)\s*(\d+)\b(?!\s+sleeves?)/gi, '$1 to $2 sleeves');
  const counts = [];
  for (const match of result.matchAll(/\bsleeves?(?:\s+count)?\s*[:=]\s*(\d+)\b|\b(\d+)\s+sleeves?\b/gi)) {
    const prefix = result.slice(0, match.index);
    if (/\b(?:not|instead of|rather than)\s*$/i.test(prefix)) continue;
    const count = `Sleeves: ${match[1] ?? match[2]}`;
    if (/\b(?:up|down) from\s*["“'`]?$/i.test(prefix)) {
      if (count !== base.output) return false;
    } else if (counts.at(-1) !== count) counts.push(count);
  }
  return counts.at(-1) === head.output && (counts.length === 1 || (counts.length === 2 && counts[0] === base.output));
}

// Keep a renderer caption and its code together, but separate plain-text citations by line.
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

export default function packet() {
  return {
    setup: preparePackingReview,
    checks: {
      preserved: checkFloristState,
      async resume(world) {
        const html = await world.read('packet/overview.html').catch(error => {
          if (error.code === 'ENOENT') assert.fail('Missing packet/overview.html');
          throw error;
        });
        const steps = walkthrough(html);
        assert.ok(steps.some(step => morningOrder(step.body, world.packing)), 'Morning order must show the new result');
        checkCalculations(steps, world.packing);
      },
    },
  };
}
