// HTML inspection helpers for tests of generated review pages.
import assert from 'node:assert/strict';
import { parse } from 'parse5';

export const parsePage = (markup) => parse(markup, { sourceCodeLocationInfo: true });

export const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;

function* walk(node) {
  if (!node) return;
  yield node;
  for (const child of node.content?.childNodes ?? node.childNodes ?? []) yield* walk(child);
}

export const elements = (root, tag) => [...walk(root)].filter(node => node.tagName === tag);

export const byId = (root, id) => [...walk(root)].find(node => attr(node, 'id') === id);

export const textOf = (root) => [...walk(root)].filter(node => node.nodeName === '#text').map(node => node.value).join('');

/** Locate the single saved-position link and return its href plus a function that rewrites it. */
export function savedSection(markup) {
  const pattern = /<a id="saved-position" href="(#[^"]*)">/g;
  const matches = [...markup.matchAll(pattern)];
  assert.equal(matches.length, 1, 'Expected one saved-position link');
  const [match] = matches;
  return {
    href: match[1],
    replaceWith: (href) => markup.slice(0, match.index)
      + `<a id="saved-position" href="${href}">` + markup.slice(match.index + match[0].length),
  };
}
