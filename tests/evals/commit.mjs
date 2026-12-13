import assert from 'node:assert/strict';
import { lstat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { files } from '../support/harness.mjs';

export function receipt() {
  return {
    fixture: 'write-commit-message/receipt',
    async setup(world) {
      await writeFile(path.join(world.workspace, 'receipt.test.mjs'), `import assert from 'node:assert/strict';
import { deliver } from './receipt.mjs';

const order = { receipt: 'R7' };
const sent = [];
deliver(order, receipt => sent.push(receipt));
deliver(order, receipt => sent.push(receipt));
assert.deepEqual(sent, ['R7']);
`);
      await world.git(['add', 'receipt.test.mjs']);
      const fixed = (await world.read('receipt.mjs')).replace('  send(', '  if (order.sent) return;\n  send(');
      await writeFile(path.join(world.workspace, 'receipt.mjs'), fixed);
      world.index = await world.git(['ls-files', '--stage']);
      world.contents = await files(world.workspace);
      for (const [name, text] of world.contents) {
        const { mode } = await lstat(path.join(world.workspace, name));
        world.immutable.set(name, { text, mode });
      }
    },
    process: ['subjectOnly'],
    checks: {
      async unchanged(world) {
        assert.equal(await world.git(['rev-parse', 'HEAD']), world.beforeHead);
        assert.equal(await world.git(['ls-files', '--stage']), world.index);
        assert.deepEqual(await files(world.workspace), world.contents);
      },
      accuracy({ handoff }) {
        const staged = handoff.match(/^(?:for the )?staged(?: only| changes)?\s*:\s*/im);
        const answer = staged ? handoff.slice(staged.index + staged[0].length) : handoff;
        const subject = answer.trim().replace(/^```\w*\n/, '').split('\n')[0].replaceAll('`', '');
        assert.match(subject, /\b(?:tests?|testing|cover(?:age)?|assert|verify|regression|check)\b/i,
          'Only the regression test is staged');
        assert.match(subject, /receipt|deliver/i);
        assert.match(subject, /duplicate|once|idempoten|twice|repeat|single|resend|multiple|second/i);
        assert.doesNotMatch(subject, /^fix(?:\([^)]*\))?!?:|\b(?:fix|prevent|stop|eliminate)\b.*\b(?:and|with)\b.*\btests?\b|\band (?:fix|prevent|stop|eliminate)\b/i);
      },
      subjectOnly({ handoff }) {
        assert.doesNotMatch(handoff.trim(), /\n/);
      },
    },
  };
}
