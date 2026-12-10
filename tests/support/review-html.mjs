import assert from 'node:assert/strict';
import { parse } from 'parse5';

export const parsePage = markup => parse(markup, { sourceCodeLocationInfo: true });
export const attr = (node, name) => node?.attrs?.find(attribute => attribute.name === name)?.value;

function* descendants(node) {
  if (!node) return;
  yield node;
  for (const child of node.childNodes ?? []) yield* descendants(child);
}

export const elements = (node, tag) => [...descendants(node)].filter(child => child.tagName === tag);
export const byId = (node, id) => [...descendants(node)].find(child => attr(child, 'id') === id);

export function textOf(node) {
  if (!node || ['style', 'script', 'template'].includes(node.tagName) || attr(node, 'hidden') !== undefined) return '';
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(textOf).join('');
}

export function savedSection(html) {
  const page = parsePage(html);
  const links = elements(page, 'a').filter(link => attr(link, 'id') === 'saved-position');
  assert.equal(links.length, 1, 'Expected one saved-position link');
  const href = attr(links[0], 'href');
  assert.match(href ?? '', /^#section-\d+$/, 'The bookmark must link to a section');
  assert.equal(byId(page, href.slice(1))?.tagName, 'section', `Missing bookmarked section ${href}`);
  const { startOffset, endOffset } = links[0].sourceCodeLocation.attrs.href;
  return { href, replaceWith: target => html.slice(0, startOffset) + `href="${target}"` + html.slice(endOffset) };
}
