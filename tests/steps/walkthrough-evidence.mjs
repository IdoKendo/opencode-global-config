import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Given, Then, When } from '@cucumber/cucumber';
import { runAgent } from '../support/harness.mjs';
import { reviewState } from '../support/review-change-assertions.mjs';
import { selected } from '../support/tool-trace.mjs';
import { checkPatchCoverage, checkTransferredLine, checkWorkingRates } from '../support/walkthrough-evidence.mjs';
import { checkPacketReads, readSharedPage } from '../support/walkthrough-reader.mjs';

async function deliveredOverview(world, directory) {
  assert.ok(selected(world.tools, 'summarize-change'), 'The writer must use summarize-change');
  const file = path.join(world.workspace, directory, 'overview.html');
  const physical = await realpath(file);
  assert.ok([file, physical].some(location => world.handoff.includes(location)), 'The handoff must give the overview.html path');
  await copyFile(file, path.join(world.artifact, 'overview.html'));
  return file;
}

Then('the delivered HTML marks only after.txt as having a patch and cites its changed line', async function () {
  this.receiverPage = await deliveredOverview(this, 'packet');
  checkPatchCoverage(await readFile(this.receiverPage, 'utf8'), JSON.parse(await this.read('.git/fixture.json')));
});

When('another reviewer receives only overview.html and asks to see the changed receiver line', async function () {
  const root = path.join(this.root, 'recipient');
  const workspace = path.join(root, 'workspace');
  const artifact = path.join(this.artifact, 'recipient');
  await mkdir(workspace, { recursive: true });
  await mkdir(artifact, { recursive: true });
  await copyFile(this.receiverPage, path.join(workspace, 'overview.html'));
  this.recipient = {
    root, workspace, artifact, model: this.model, timeout: this.timeout, immutable: new Map(),
    env: { ...this.env, PWD: workspace, PATH: process.env.PATH,
      XDG_CONFIG_HOME: path.join(root, 'config'), GIT_CEILING_DIRECTORIES: root },
    scenario: { prompt: 'I received only overview.html. Take me to the code section that shows the changed line '
      + 'in after.txt. Use only this page; you have no repository, authoring skill, or external sources.' },
    before: await readSharedPage(workspace),
  };
  await runAgent(this.recipient);
});

Then('their saved link opens the cited code section they saw and the rest of the page is unchanged', async function () {
  const { before, workspace, artifact, handoff } = this.recipient;
  const after = await readSharedPage(workspace);
  await writeFile(path.join(artifact, 'overview.html'), after);
  await checkPacketReads(this.recipient);
  const { head } = JSON.parse(await this.read('.git/fixture.json'));
  checkTransferredLine(before, after, handoff, head);
});

Given('the 2500-cent shipment costs 500 cents in HEAD, 350 in the index, and 240 with the new rate file', async function () {
  const file = path.join(this.workspace, 'shipping.mjs');
  const original = await this.read('shipping.mjs');
  await writeFile(file, original.replace(': 500;', ': 350;'));
  await this.git(['add', 'shipping.mjs']);
  await writeFile(path.join(this.workspace, 'current-rate.mjs'), 'export const rate = 240;\n');
  const working = "import { rate } from './current-rate.mjs';\n\n" + original.replace(': 500;', ': rate;');
  await writeFile(file, working);
  this.immutable.get('shipping.mjs').text = working;
  for (const [revision, fee] of [['HEAD:shipping.mjs', 500], [':shipping.mjs', 350]]) {
    const source = await this.git(['show', revision]);
    const { shipping } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    assert.equal(shipping(2500), fee, revision);
  }
  const { shipping } = await import(pathToFileURL(file));
  assert.equal(shipping(2500), 240, 'The working module must use the untracked rate');
  this.beforeReview = await reviewState(this);
  assert.match(this.beforeReview.status, /^\?\? current-rate\.mjs$/m);
});

Then('the delivered HTML shows each fee and its source, with staged, unstaged and untracked files identified', async function () {
  const file = await deliveredOverview(this, '.git/shipping-review');
  checkWorkingRates(await readFile(file, 'utf8'), this.beforeReview.head);
});
