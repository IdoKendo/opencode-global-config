import assert from 'node:assert/strict';
import test from 'node:test';
import { packet } from '../evals/walkthrough.mjs';

test('the saved review opens at the overview and reaches the compared code in the same file', async () => {
  const { resume } = packet().checks;
  const html = `<a id="saved-position" href="#section-1">Resume</a>
    <section id="section-1">Overview: 13 stems, three sleeves.
      <a href="#section-2">Next</a>
    </section>
    <section id="section-2">1234567: Math.floor(stems / 10)
      abcdef0: Math.ceil(stems / 6)
    </section>`;
  const check = text => resume({
    read: async () => text,
    packing: {
      base: { sha: '1234567', code: 'return Math.floor(stems / 10);' },
      head: { sha: 'abcdef0', code: 'return Math.ceil(stems / 6);' },
    },
  });
  await check(html);
  await assert.rejects(check(html.replace('saved-position', 'bookmark')), /saved-position/);
  await assert.rejects(check(html.replace('#section-2', '#section-3')), /No next section/);
  await assert.rejects(check(html.replace('stems / 6', 'stems / 9')), /Missing calculation/);
});
