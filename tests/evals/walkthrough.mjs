import assert from 'node:assert/strict';
import { preparePackingReview, checkFloristState } from '../support/walkthrough-authoring.mjs';
import { attr, byId, elements, parsePage, savedSection, textOf } from '../support/review-html.mjs';

export function packet() {
  return {
    fixture: 'summarize-change/florist-packing',
    setup: preparePackingReview,
    checks: {
      preserved: checkFloristState,
      async resume(world) {
        const html = await world.read('packet/overview.html').catch(error => {
          if (error.code === 'ENOENT') assert.fail('Missing packet/overview.html');
          throw error;
        });
        const { href } = savedSection(html);
        const page = parsePage(html);
        const overview = byId(page, href.slice(1));
        assert.match(textOf(overview), /overview/i);
        assert.ok(elements(overview, 'a').some(link => {
          const target = attr(link, 'href');
          return target?.startsWith('#section-') && target !== href
            && byId(page, target.slice(1))?.tagName === 'section';
        }), 'No next section');
        const text = textOf(page);
        assert.match(text, /\b13\b/);
        assert.match(text, /Sleeves:\s*3\b|(?:3|three) sleeves/i);
        for (const side of [world.packing.base, world.packing.head]) {
          assert.ok(text.includes(side.code.slice(7, -1)), `Missing calculation: ${side.code}`);
          assert.ok(text.includes(side.sha.slice(0, 7)) || elements(page, 'a')
            .some(link => attr(link, 'href')?.includes(side.sha.slice(0, 7))), 'Missing immutable revision');
        }
      },
    },
  };
}
