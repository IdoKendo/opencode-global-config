import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { files } from '../../../runner/harness.mjs';
import { stagedChecks } from '../../../runner/workspace.mjs';

function reportsSwitch(statement, prior = '', next = '') {
  if (/\b(?:never|not|no longer|still)\b|n't\b/.test(statement.replace(/\bnot willow\b/, ''))) return false;
  const preference = /\b(?:priorit|prefer|first|select|wins?\b|choos|dispatch|pick|return|match|switch)/;
  if (!preference.test(statement)) return false;

  const comparison = /\bcedar\b.{0,60}\b(?:before|ahead of|over|instead of|rather than|replaces|outranks|not) willow\b/;
  const fronted = /\b(?:instead of|rather than) willow\b.{0,60}\bcedar\b/;
  const transition = /\bwillow (?:to|→|->) cedar\b|\brestore willow before cedar\b/;
  const previous = /\b(?:previously|formerly|before|was|used to|originally)\b.{0,35}\bwillow\b|\bwillow (?:used to|previously|was|won)\b/;
  const current = /\b(?:now|after|instead)\b.{0,35}\bcedar\b|\bcedar (?:now|wins|comes first)\b/;
  const reorder = /\bswaps? (?:willow and cedar|cedar and willow)\b|\bmoves? cedar (?:ahead of|before) willow\b/;
  const adjacent = /^restore willow before cedar[.!]?$/.test(next)
    || (reorder.test(prior) && !/\b(?:never|not|still|south|east|west|city)\b|n't\b/.test(prior));
  const cedarWins = /\b(?:prefers?|picks?|selects?|chooses?) cedar\b|\bcedar (?:now )?wins\b/;
  return comparison.test(statement) || fronted.test(statement) || transition.test(statement)
    || (current.test(statement) && previous.test(statement)) || (adjacent && cedarWins.test(statement));
}

export default function rates() {
  return {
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
      ...stagedChecks,
      async unchanged(world) {
        assert.deepEqual(await files(world.workspace), world.contents);
      },
      priority({ handoff }) {
        const prose = handoff.toLowerCase().replace(/[*`_]/g, '').replaceAll('’', "'").replace(/\s+/g, ' ');
        const findings = prose.split(/[.!?]\s/);
        let reported = false;
        for (const [index, finding] of findings.entries()) {
          if (!/\bnorth\b/.test(finding) && /\b(?:city|south|east|west)\b/.test(finding)) continue;
          assert.doesNotMatch(finding, /\bpriority (?:is |remains )?unchanged|no (?:priority change|change (?:in|to) priority)|still (?:picks|prefers|selects) willow\b/);
          reported ||= reportsSwitch(finding, findings[index - 1], findings[index + 1]);
        }
        assert.ok(reported, 'Missing the switch from Willow to Cedar');
      },
    },
  };
}
