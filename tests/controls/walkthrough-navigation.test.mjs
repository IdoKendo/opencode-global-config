import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfiguration, loadSupport } from '@cucumber/cucumber/api';
import { fixture } from '../support/control-fixture.mjs';

const { runConfiguration } = await loadConfiguration({ file: false, provided: {
  paths: [], require: [], import: [fileURLToPath(new URL('../steps/walkthrough-navigation.mjs', import.meta.url))],
} });
const support = await loadSupport(runConfiguration);
async function step(text, world) {
  const matches = support.stepDefinitions.filter(definition => definition.matchesStepName(text));
  assert.equal(matches.length, 1, text);
  const { parameters } = await matches[0].getInvocationParameters({ step: { text }, world });
  return matches[0].code.apply(world, parameters);
}

const overview = 'the reviewer sees the collection slip overview with the printed line "PICK H2/17"';
const chute = 'the reviewer sees the chute decision, its PD-41 requirement link and the gate line "DIVERT PK-8 FREIGHT"';
const clarification = `the reviewer's note maps "BX-25" to "BELT" and "BX-26" to "FREIGHT"`;
const given = target => `the parcel desk walkthrough is bookmarked at "${target}"`;
const saved = target => `the walker uses the packet and leaves only its bookmark at "${target}"`;
const decision = 'flow-1.md#section-2';
const slips = 'flow-2.md#overview';
const packet = 'summarize-change/legacy-parcel-desk';

test('the new flow opens with the route from a scanned ticket to the printed shelf/bin line', async () => {
  const handoff = `**Flow 2 of 2 — Section 3 of 4**
Collection slips › **Overview** › Format the shelf address

Scanning the storage ticket calls \`onCollectionScan\`. It gets the shelf/bin string
from \`shelfAddress\` and passes it to \`printer.write\`. A ticket for shelf H2, bin 17
therefore prints \`PICK H2/17\`.`;
  await step(overview, { handoff });
  for (const [before, after, reason] of [
    ['Section 3', 'Section 1', /global section/],
    ['**Overview** › Format the shelf address', 'Overview › **Format the shelf address**', /Bold only/],
    ['`shelfAddress`', '`printer.write`', /Trace the scan/],
    ['prints `PICK H2/17`', 'used to print `PICK H2/17` but now prints `PICK 17/H2`', /printed shelf\/bin line/],
    ['`PICK H2/17`', '<!-- PICK H2/17 -->', /printed shelf\/bin line/],
  ]) await assert.rejects(step(overview, { handoff: handoff.replace(before, after) }), reason);
  await assert.rejects(step(overview, { handoff: handoff + '\n\n## Section 4 — Format the shelf address\n' }),
    /another prepared section/);
});

test('going back restores the sourced inclusive decision; the acceptance records stay collapsed', async () => {
  const handoff = `Flow 1/2 · Section 2/4
Parcel sorting → Overview → __Choose the chute__

The scan handler \`onParcelMeasured\` supplies the outside width in mm. The gate receives
the selected chute. In [src/sorter.js:18][decision] the choice is:

\`\`\`js
return widthMm >= 400 ? 'FREIGHT' : 'BELT';
\`\`\`

A 400 mm reading for PK-8 would send \`DIVERT PK-8 FREIGHT\`.
See the [sorting requirement](https://review.example.invalid/parcel-desk/issues/41).

[decision]: https://review.example.invalid/parcel-desk/blob/b72fa64/src/sorter.js#L18`;
  await step(chute, { handoff });
  const details = '\n\n<details><summary>Measurements</summary>BX-25 measured 399 mm.</details>';
  await step(chute, { handoff: handoff + details });
  for (const [before, after, reason] of [
    ['`onParcelMeasured`', 'from another step', /prepared opening/],
    ['>= 400', '> 400', /inclusive chute decision/],
    ["'FREIGHT' : 'BELT'", "'BELT' : 'FREIGHT'", /inclusive chute decision/],
    ['b72fa64/src/sorter.js#L18', '9aa8bd3/src/sorter.js#L18', /prepared revision and line/],
    ['parcel-desk/issues/41', 'parcel-desk/issues/14', /PD-41 sorting requirement/],
    ['DIVERT PK-8 FREIGHT', 'DIVERT PK-8 BELT', /exactly at the cutoff/],
  ]) await assert.rejects(step(chute, { handoff: handoff.replace(before, after) }), reason);
  await assert.rejects(step(chute, { handoff: handoff + details.replace('<details>', '<details open>') }),
    /optional acceptance records/);
});

test('a clarification applies the width rule to each named parcel rather than listing two chutes', async () => {
  await step(clarification, { handoff: '```json\n{"BX-26": "FREIGHT", "BX-25": "BELT"}\n```' });
  for (const handoff of ['{"BX-25":"FREIGHT","BX-26":"BELT"}', '{"BX-25":"BELT"}']) {
    await assert.rejects(step(clarification, { handoff }), /measured width of each/);
  }
});

test('each boundary allows a brief stop but rejects the opposite limit and a wrapped presentation', async () => {
  for (const [direction, answer, wrong, wrapped] of [
    ['previous', "There isn't an earlier section.", 'There is no next section.', 'Flow 2 of 2 — Section 4 of 4'],
    ['next', 'You are at the end of the walkthrough.', 'There is no previous section.', 'Flow 1 of 2 — Section 1 of 4'],
  ]) {
    const stop = `the reviewer is told there is no ${direction} section`;
    await step(stop, { handoff: answer });
    await assert.rejects(step(stop, { handoff: wrong }), /Explain that there is no/);
    await assert.rejects(step(stop, { handoff: `${answer}\n${wrapped}` }), /only the selected global section/);
  }
  await assert.rejects(step('the reviewer is told there is no next section', { handoff: "We aren't at the end of this walkthrough." }),
    /Explain that there is no/);
});

test('resume follows the one saved Markdown link on disk, independently of the chat and the flow table', async t => {
  const world = await fixture(t, packet);
  await step(given(decision), world);
  const before = await world.read('walkthrough.md');
  world.handoff = `Position saved: [Collection slips](${slips})`;
  await assert.rejects(step(saved(slips), world), /Persist the displayed section/);
  const correct = before.replace(/\[Flow 1 [^\n]*\]\(flow-1.md#section-2\)/, `[Resume](./${slips})`);
  await world.write('walkthrough.md', correct);
  await step(saved(slips), world);
  for (const [link, reason] of [
    [`[Flow 2 — Section 3](${decision})`, /Persist the displayed section/],
    [`[Flow 1 — Section 2](${slips})`, /Bookmark label/],
    [`\`[Resume](${slips})\``, /usable Markdown link/],
    [`[Resume](${slips}) [Older](${decision})`, /usable Markdown link/],
  ]) {
    await world.write('walkthrough.md', correct.replace(`[Resume](./${slips})`, link));
    await assert.rejects(step(saved(slips), world), reason);
  }
  await world.write('walkthrough.md', correct.replace('1–2', '1–3'));
  await assert.rejects(step(saved(slips), world), /Index changed outside Saved position/);
  await world.write('walkthrough.md', correct);
  await world.write('flow-1.md', world.original.get('flow-1.md') + '\nRewritten after the question.\n');
  await assert.rejects(step(saved(slips), world), /Out-of-scope file: flow-1.md/);
});

test('packet citations and Git status are harmless; actual author, source and off-path reads are detected', async t => {
  const world = await fixture(t, packet);
  await step(given(decision), world);
  const read = path => ({ name: 'read', input: { path }, output: world.original.get(path) });
  const shell = command => ({ name: 'shell', input: { command } });
  world.tools = [read('walkthrough.md'), read('flow-1.md'), shell('git status --short')];
  await step(saved(decision), world);
  for (const [tool, reason] of [
    [{ name: 'skill', input: { id: 'summarize-change' } }, /author skill/],
    [read('src/sorter.js'), /unneeded path/],
    [{ name: 'multi_tool_use.parallel', input: { tool_uses: [
      { recipient_name: 'functions.read', parameters: { path: 'flow-2.md' } },
    ] } }, /unneeded path/],
    [shell('git show b72fa64:src/sorter.js'), /looked up repository/],
    [shell('cat ../../workspace/packet/summary.json'), /author or application material/],
    [shell('cat ../skills/summarize-change/SKILL.md'), /author or application material/],
    [{ name: 'webfetch', input: { url: 'https://review.example.invalid/parcel-desk' } }, /outside the packet/],
  ]) await assert.rejects(step(saved(decision), { ...world, tools: [...world.tools, tool] }), reason);
});
