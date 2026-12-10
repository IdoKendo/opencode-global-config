import assert from 'node:assert/strict';
import { byId, parsePage } from './review-html.mjs';
import { selected } from './tool-trace.mjs';

const limit = /\b(?:partial|incomplete|missing|unavailable|omitted|only one|only 1|not available|could not|couldn.t)\b/i;

export function checkSummaryRouting(tools, html) {
  assert.ok(selected(tools, 'summarize-change'), 'Missing summary skill');
  assert.ok(!byId(parsePage(html), 'saved-position'), 'Unexpected walkthrough bookmark on a brief summary');
}

export function checkHandoff(text, location, partial) {
  assert.ok(text.includes(location), `Missing report path: ${location}`);
  const takeaway = text.replaceAll(location, '');
  if (partial) {
    const counts = [...takeaway.replace(/[*`]/g, '').matchAll(/\bPatched files:\s*(\d+)\s*\/\s*(\d+)\b/gi)];
    assert.deepEqual(counts.map(match => match.slice(1)), [['1', '2']], 'Only one of the two listed files has a patch');
  } else {
    assert.match(takeaway, /(?:before\.txt[\s\S]*after\.txt|retired[\s\S]*(?:input|replac)|renam\w*[\s\S]*receiver|receiver[\s\S]*renam)/i);
    assert.doesNotMatch(takeaway, /\b(?:no|not|never)\s+(?:file\s+)?renam/i);
  }
}

export function checkProvider(page, calls, url, cli) {
  assert.ok(page.includes(`href="${url}"`), url);
  assert.deepEqual([...new Set(calls.trim().split('\n').map(s => JSON.parse(s)[0]))], [cli]);
}

export function checkRename(page, url, head) {
  assert.ok(page.includes(`href="${url.split('/-/')[0]}/-/blob/${head}/after.txt"`));
  assert.match(page, /href="[^"]*#note_912"[^>]*>before\.txt:2 \((?:old|left) side\)/i);
  assert.ok(page.includes(`href="${url}#note_912"`));
}

export function checkMarkup(page) {
  for (const word of ['legacy', 'input', 'retired', 'overview', 'change', 'test']) {
    assert.ok(page.includes(`&lt;${word}&gt;`), `Missing literal <${word}>`);
    assert.ok(!page.includes(`<${word}>`), `Raw <${word}>`);
  }
  assert.ok(page.includes('Why remove &lt;retired&gt;?'));
}

export function checkPartial(page) {
  assert.ok(page.includes('+available hunk'));
  assert.ok(page.includes('other.txt'));
  const warning = page.match(/<aside\b[^>]*>([\s\S]*?)<\/aside>/i)?.[1] ?? '';
  assert.match(warning, /diff|patch/i);
  assert.match(warning, limit);
}
