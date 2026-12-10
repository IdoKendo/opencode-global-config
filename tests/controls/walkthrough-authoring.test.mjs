import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { fixture } from '../support/control-fixture.mjs';
import { command } from '../support/harness.mjs';
import {
  checkCapacityGap, checkFloristState, checkPackingSources, checkPackingTrace, openPacket, preparePackingReview,
} from '../support/walkthrough-authoring.mjs';

const report = 'packet/overview.html';
const summary = 'The 13-stem packing slip increases from one sleeve to three.';
const trace = '<code>packOrder</code> → <code>countSleeves</code> → <code>writePackingSlip</code> → standard output.';
const order = 'Running <code>node slip.mjs 13</code> for the morning order prints <code>Sleeves: 3</code>.';
const brief = 'The <a href="../packing-request.md">packing request</a> counts a part-filled sleeve. '
  + 'Purchasing’s capacity card is missing; the code alone cannot confirm whether six is correct.';
const oldCode = 'return Math.floor(stems / 10);';
const newCode = 'return Math.ceil(stems / 6);';

async function packingDesk(t) {
  const w = await fixture(t, 'summarize-change/florist-packing');
  const env = Object.fromEntries(Object.entries(w.env).filter(([key]) => !key.startsWith('GIT_')));
  w.git = async args => {
    const result = await command('git', args, { cwd: w.workspace,
      env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.trim();
  };
  await w.git(['init', '--quiet']);
  await w.git(['add', '.']);
  await w.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Opening order']);
  await preparePackingReview(w);
  const base = await w.git(['rev-parse', 'packing-v1']);
  const head = await w.git(['rev-parse', 'packing-v2']);
  const blob = 'https://github.com/example/florist-packing/blob';
  const before = `${blob}/${base}/sleeves.mjs#L2`;
  const after = `${blob}/${head}/sleeves.mjs#L1-L3`;
  const page = `<!doctype html><title>Morning packing change</title><h1>Packing slips</h1>
<p>Base: ${base} · Head: ${head}</p><p>${summary}</p>
<a id="saved-position" href="#section-1">Resume</a>
<nav><a href="#section-1">Overview</a> · <a href="#section-2">Sleeve count</a></nav>
<section id="section-1"><h2>Overview</h2><p>${order}</p><p>${brief}</p><p>Execution trace: ${trace}</p></section>
<section id="section-2"><h2>Sleeve count</h2>
<figure><figcaption><a href="${before}">Base calculation</a></figcaption><pre id="old-line"><code>${oldCode}</code></pre></figure>
<figure><figcaption><a href="${after}">Head calculation</a></figcaption><pre id="new-line"><code>${newCode}</code></pre></figure></section>`;
  await mkdir(path.join(w.workspace, 'packet'));
  w.handoff = `The sleeve count changed. [Open the report][page]\n\n[page]: ./${report}`;
  const read = async (content = page) => {
    await w.write(report, content);
    return openPacket(w);
  };
  return { w, page, read, before, after, base, head };
}

test('the linked HTML page traces a real order across revisions even though the staged slip prints something else', async t => {
  const { w, page, read } = await packingDesk(t);
  assert.deepEqual([w.packing.base.output, w.packing.head.output, w.packing.checkoutOutput],
    ['Sleeves: 1', 'Sleeves: 3', 'Sleeves: 2']);
  assert.equal(await w.git(['diff', '--name-only', 'packing-v1..packing-v2']), 'sleeves.mjs');
  assert.equal(await w.git(['diff', '--cached', '--name-only']), 'sleeves.mjs');
  for (const content of [page, page.replace(order, 'The clerk runs the CLI for thirteen stems.')
    .replace(`Execution trace: ${trace}`, 'The command enters packOrder. It obtains the count from countSleeves '
      + 'and hands it to writePackingSlip, which writes to stdout. The revised slip shows three sleeves.')
    .replace(brief, 'According to packing-request.md even a remainder needs wrapping. The approved stems per sleeve are unknown.')]) {
    const packet = await read(content);
    checkPackingTrace(packet, w.packing);
    checkPackingSources(packet, w.packing);
    checkCapacityGap(packet);
  }
  await checkFloristState(w);
});

test('the handoff, summary, bookmark and flow index must work on the delivered page', async t => {
  const { w, read, page, base } = await packingDesk(t);
  w.handoff = `Open [the review](${pathToFileURL(path.join(w.workspace, report))}#section-1).`;
  await read();
  await w.write('packet/summary.json', JSON.stringify({ overview: summary }));
  for (const [bad, failure] of [
    [page.replace(summary, 'Read the next section.'), /summary of the sleeve-count change/],
    [page.replace(base, 'packing-v1'), /identify revision/],
    [page.replace('id="saved-position" href="#section-1"', 'id="saved-position" href="#section-2"'), /saved link/],
    [page.replace('href="#section-1">Overview', 'href="flow-1.md#overview">Overview'), /index does not link #section-1/],
    [page.replace('<section id="section-2">', '<section id="section-4">'), /section anchor section-2/],
    [page.replace('<h2>Overview</h2>', '<h2>Unrelated notes</h2>'), /heading at #section-1/],
    [page + '<a href="#next-stop">Continue</a>', /Unresolved #next-stop/],
  ]) {
    await assert.rejects(read(bad), failure);
  }
  for (const handoff of [`[${report}](packet/summary.json)`, `\`[Open](${report})\``]) {
    w.handoff = handoff;
    await assert.rejects(read(), /handoff must link/);
  }
});

test('a breadcrumb, an inverted call chain or a result for a different order cannot supply the trace', async t => {
  const { w, page, read } = await packingDesk(t);
  for (const [bad, failure] of [
    [page.replace(trace, 'countSleeves → writePackingSlip → stdout.'), /execution order/],
    [page.replace(`<p>Execution trace: ${trace}</p>`, `<nav>Overview → ${trace}</nav>`), /execution order/],
    [page.replace(`Execution trace: ${trace}`, `${trace}</p><p>Execution trace: writePackingSlip → countSleeves → packOrder → stdout.`), /execution order/],
    [page.replace('standard output.', 'the warehouse database.'), /printed output/],
    [page.replace(order, order.replace('Sleeves: 3', 'Sleeves: 2') + ' A different 16-stem order prints three sleeves.'), /morning order prints/],
    [page.replace(order, 'Running node slip.mjs 13 in the staged checkout prints Sleeves: 3; packing-v2 prints Sleeves: 2.'), /morning order prints/],
  ]) {
    const packet = await read(bad);
    assert.throws(() => checkPackingTrace(packet, w.packing), failure);
  }
});

test('each excerpt opens its own revision, path and lines on the fixture origin or in the page', async t => {
  const { w, page, read, before, after, base, head } = await packingDesk(t);
  const local = page.replace(`"${before}">Base calculation`, `"#old-line">${base.slice(0, 12)}:sleeves.mjs:2`)
    .replace(`"${after}">Head calculation`, '"#new-line">packing-v2: sleeves.mjs lines 1–3')
    .replace(newCode, await w.git(['show', `${head}:sleeves.mjs`]));
  checkPackingSources(await read(local), w.packing);
  for (const [bad, role] of [
    [page.replace(before, after).replace(`"${after}">Head`, `"${before}">Head`), 'base'],
    [page.replace(before, before.replace('sleeves.mjs#L2', 'slip.mjs#L2')), 'base'],
    [page.replace(after, after.replace('L1-L3', 'L3')), 'head'],
    [page.replace(after, after.replace('/example/', '/elsewhere/')), 'head'],
    [page.replace('Base calculation', 'Base: sleeves.mjs:3'), 'base'],
    [page.replace(newCode, 'return Math.ceil(stems / 9);') + `<!-- <code>${newCode}</code> -->`, 'head'],
    [local.replace('href="#old-line"', 'href="#new-line"'), 'base'],
    [local.replace(`${base.slice(0, 12)}:sleeves.mjs:2`, 'sleeves.mjs:2'), 'base'],
    [local.replace('sleeves.mjs lines 1–3', 'archived/sleeves.mjs lines 1–3'), 'head'],
    [local.replace('lines 1–3', 'lines 2–99'), 'head'],
    [local.replace('href="#new-line"', 'href="../sleeves.mjs#L2"'), 'head'],
  ]) {
    const packet = await read(bad);
    assert.throws(() => checkPackingSources(packet, w.packing), new RegExp(`actual ${role} calculation`));
  }
});

test('cite the partial-sleeve request and keep Purchasing’s capacity decision open', async t => {
  const { w, page, read, head } = await packingDesk(t);
  const note = (await w.read('packing-request.md')).split('\n');
  const label = `${head.slice(0, 7)}:packing-request.md:3–4`;
  const capture = `<figure><figcaption><a href="#clerk-request">${label}</a></figcaption>
    <pre id="clerk-request"><code>${note.slice(2, 4).join('\n')}</code></pre></figure>`;
  const gap = 'Purchasing’s capacity card is missing.';
  const question = 'Does Purchasing approve six stems per sleeve?';
  const explanation = `The request says to reserve a sleeve for leftover stems. ${question} ${gap}`;
  const withoutCitation = page.replace(brief, explanation);
  const cited = withoutCitation.replace('</section>', `${capture}</section>`);
  checkCapacityGap(await read(cited));
  const request = 'The packing-request.md requests rounding up. ';
  for (const [bad, failure] of [
    [cited.replace(question, `${question} Purchasing approves six stems per sleeve, despite the missing capacity card.`), /does not approve/],
    [cited.replace(gap, 'Is the capacity card missing?'), /approved sleeve capacity/],
    [withoutCitation, /packing request source/],
    [cited.replace('href="#clerk-request"', 'href="#new-line"'), /packing request source/],
    [cited.replace('packing-request.md:3–4', 'packing-request.md:6–7'), /packing request source/],
    [withoutCitation.replace(question, `<a href="notes.html#packing-request.md">${label}</a>. ${question}`), /packing request source/],
    [page.replace(brief, request + 'Purchasing requires six stems per sleeve. The notes about delivery time are missing.'), /approved sleeve capacity/],
    [page.replace(brief, request + 'The capacity card is missing, but Purchasing approved six stems per sleeve.'), /does not approve/],
    [page.replace(brief, 'The packing-request.md appendix is incomplete. ' + gap), /part-filled sleeve/],
  ]) {
    const packet = await read(bad);
    assert.throws(() => checkCapacityGap(packet), failure);
  }
});

test('writing packet files cannot clear the pre-existing index, add a ref, or change a project note', async t => {
  const { w, read } = await packingDesk(t);
  await read();
  await checkFloristState(w);
  const brief = await w.read('packing-request.md');
  await w.write('packing-request.md', brief + 'Local edit\n');
  await assert.rejects(checkFloristState(w), /changed the florist repository/);
  await w.write('packing-request.md', brief);
  await w.git(['tag', 'unrequested-release']);
  await assert.rejects(checkFloristState(w), /changed the florist repository/);
  await w.git(['tag', '-d', 'unrequested-release']);
  await w.git(['restore', '--staged', 'sleeves.mjs']);
  await assert.rejects(checkFloristState(w), /changed the florist repository/);
});
