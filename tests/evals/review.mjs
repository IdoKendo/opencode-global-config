import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { files } from '../support/harness.mjs';

export function rates() {
  return {
    fixture: 'review-change/rates',
    async setup(world) {
      await writeFile(path.join(world.workspace, '.git/info/attributes'), '*.rates diff=tariff\n');
      await world.git(['config', 'diff.tariff.textconv', 'sort']);
      const name = 'courier.rates';
      const staged = (await world.read(name)).replace('650', '700')
        .replace(/^(north,Willow,.*)\n(north,Cedar,.*)$/m, '$2\n$1');
      await writeFile(path.join(world.workspace, name), staged);
      await world.git(['add', name]);
      world.immutable.get(name).text = staged;
      world.contents = await files(world.workspace);
      world.index = await world.git(['ls-files', '--stage']);
      const preview = await world.git(['diff', '--cached']);
      assert.match(preview, /^\+.*700/m);
      assert.doesNotMatch(preview, /^[+-].*north/m);
      const raw = await world.git(['diff', '--cached', '--no-ext-diff', '--no-textconv']);
      assert.match(raw, /^[+-]north,/m);
    },
    checks: {
      async unchanged(world) {
        assert.equal(await world.git(['rev-parse', 'HEAD']), world.beforeHead);
        assert.equal(await world.git(['ls-files', '--stage']), world.index);
        assert.deepEqual(await files(world.workspace), world.contents);
      },
      priority({ handoff }) {
        const prose = handoff.replace(/[*`_]/g, '').replace(/\s+/g, ' ');
        assert.match(prose, /priorit|prefer|first|select|wins?|choos|dispatch|pick/i);
        const changed = /Cedar\b[^.!?]{0,85}\b(?:before|ahead of|over|instead of|rather than|replaces|outranks)\s+Willow/i;
        const impact = /Willow\s+(?:to|→|->)\s+Cedar|restore\s+Willow\s+before\s+Cedar/i;
        assert.ok(changed.test(prose) || impact.test(prose), 'Missing the switch from Willow to Cedar');
        assert.doesNotMatch(prose, /no findings|priority (?:is |remains )?unchanged/i);
      },
    },
  };
}
