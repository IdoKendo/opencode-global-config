import assert from 'node:assert/strict';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { statements } from './tool-trace.mjs';

const { marked } = createRequire(new URL('../../plugins/link-clicks/package.json', import.meta.url))('marked');
export const savedBlock = /^## Saved position[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m;

export function bookmark(index) {
  const block = index.match(savedBlock);
  assert.ok(block, 'Missing Saved position');
  const tokens = marked.lexer(block[1].trim());
  const [link] = tokens[0]?.tokens ?? [];
  assert.ok(tokens.length === 1 && tokens[0].type === 'paragraph' && tokens[0].tokens.length === 1
    && link.type === 'link' && link.text.trim(), 'Saved position must contain one usable Markdown link');
  return { target: link.href.replace(/^\.\//, ''), label: link.text };
}

export async function readSharedPage(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  assert.deepEqual(entries.map(entry => entry.name), ['overview.html'], 'The recipient must have only overview.html');
  assert.ok(entries[0].isFile(), 'The recipient must have a standalone file');
  return readFile(path.join(directory, 'overview.html'), 'utf8');
}

export async function checkPacketReads(world, allowed = new Set(['', 'overview.html'])) {
  const roots = [world.workspace, await realpath(world.workspace)];
  const calls = world.tools.flatMap(tool => tool.input?.tool_uses?.map(call => ({
    name: call.recipient_name, input: call.parameters,
  })) ?? [tool]);
  for (const tool of calls) {
    const name = tool.name.split(/[._]/).at(-1);
    const input = tool.input ?? {};
    if (name === 'skill') {
      assert.notEqual(input.id ?? input.name, 'summarize-change', 'Walker opened the author skill');
    }
    if (['read', 'grep', 'glob'].includes(name) && input.path) {
      const requested = path.resolve(world.workspace, input.path);
      assert.ok(roots.some(root => allowed.has(path.relative(root, requested))),
        `Walker opened an unneeded path: ${input.path}`);
    }
    assert.ok(!['webfetch', 'websearch'].includes(name), 'Walker looked up material outside the packet');
    for (const command of statements(tool)) {
      assert.doesNotMatch(command, /^(?:\S*\/)?(?:curl|wget|gh|glab)\b|^(?:\S*\/)?git\b.*\b(?:show|blame|grep|clone|fetch)\b/,
        'Walker looked up repository or remote material');
      if (/^(?:\S*\/)?(?:cat|head|tail|sed|rg|grep|awk)\b/.test(command)) {
        assert.doesNotMatch(command, /\b(?:(?:SKILL|TEMPLATE)\.md|(?:evidence|summary)\.json|src\/(?:sorter|collection)\.js)\b/,
          'Walker read author or application material');
        for (const file of command.match(/\bflow-\d+\.md\b/g) ?? []) {
          assert.ok(allowed.has(file), `Walker opened an unneeded path: ${file}`);
        }
      }
    }
  }
}
