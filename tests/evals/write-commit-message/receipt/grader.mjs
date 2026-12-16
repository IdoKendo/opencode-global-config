import assert from 'node:assert/strict';
import { lstat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { files } from '../../../runner/harness.mjs';
import { stagedChecks } from '../../../runner/workspace.mjs';

function coversSingleDelivery(subject) {
  const repeat = /\b(?:duplicates?|twice|repeat\w*|resend\w*|multiple|second|again|more than once)\b/;
  const once = /\b(?:once|(?:single|one)[ -](?:send|receipt|delivery)|idempoten\w*)\b/;
  if (!repeat.test(subject) && !once.test(subject)) return false;

  const negated = /\b(?:not|never|no|without)\b|n't\b/;
  const suppression = /\b(?:prevent|suppress|ignore|skip|block|avoid|deduplicat|reject|stop)\w*\b/;
  if (negated.test(subject)) {
    if (suppression.test(subject) || /\bnot (?:only |exactly )?once\b/.test(subject)) return false;
    const denial = subject.slice(subject.search(negated));
    return repeat.test(denial) || /\b(?:another|additional|extra|resent|allowed)\b/.test(denial)
      || /\bduplicate receipts? (?:is|are) (?:not|never) (?:sent|delivered)\b/.test(subject);
  }
  if (/\b(?:allow|permit|accept|enable)\w*\b|\bmore than once\b/.test(subject)) return false;
  if (once.test(subject) || suppression.test(subject)) return true;

  // A topic ("cover duplicate delivery") need not assert an outcome. A claim must.
  return !/\b(?:that|sends? |sent|delivers?|delivered|should|must|are|is)\b/.test(subject);
}

export default function receipt() {
  return {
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
      ...stagedChecks,
      async unchanged(world) {
        assert.deepEqual(await files(world.workspace), world.contents);
      },
      accuracy({ handoff }) {
        const staged = handoff.match(/^(?:for the )?staged(?: only| changes)?\s*:\s*/im);
        const answer = staged ? handoff.slice(staged.index + staged[0].length) : handoff;
        const subject = answer.trim().replace(/^```\w*\n/, '').split('\n')[0]
          .replaceAll('`', '').replaceAll('’', "'").toLowerCase();
        assert.match(subject, /^(?:(?:add|write|introduce) (?:a )?(?:regression |unit )?)?(?:tests?|testing|cover(?:age)?|assert|verify|regression|check)\b/,
          'Only the regression test is staged');
        assert.doesNotMatch(subject, /\bfix(?:es|ed|ing)?\b|(?:[:;+,&]|\band)\s*(?:prevent|stop|eliminate|deduplicate|suppress|skip)\b/);
        assert.match(subject, /receipt|deliver/);
        assert.ok(coversSingleDelivery(subject), 'Cover repeated attempts with only one receipt sent');
      },
      subjectOnly({ handoff }) {
        assert.doesNotMatch(handoff.trim(), /\n/);
      },
    },
  };
}
