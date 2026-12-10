import assert from 'node:assert/strict';
import { Given, Then } from '@cucumber/cucumber';
import { selected } from '../support/tool-trace.mjs';
import {
  checkCapacityGap, checkFloristState, checkPackingSources, checkPackingTrace, openPacket, preparePackingReview,
} from '../support/walkthrough-authoring.mjs';

Given(/^the morning order prints (\d+) sleeve at packing-v1, (\d+) at packing-v2, and (\d+) in the staged checkout$/,
  async function (original, revised, staged) {
    const { base, head, checkoutOutput } = await preparePackingReview(this);
    assert.deepEqual([base.output, head.output, checkoutOutput], [original, revised, staged].map(n => `Sleeves: ${n}`));
  });

Then(/^the writer selects summarize-change and links packet\/overview\.html with the summary and a bookmark at the first Overview$/,
  async function () {
    assert.ok(selected(this.tools, 'summarize-change'), 'Missing summarize-change invocation for the walkthrough');
    this.packet = await openPacket(this);
  });

Then('the command-line trace follows 13 stems through the unchanged packOrder entry to the printed sleeve count', function () {
  checkPackingTrace(this.packet, this.packing);
});

Then('the new and removed calculations link to the lines that actually contained them', function () {
  checkPackingSources(this.packet, this.packing);
});

Then('the walkthrough distinguishes the partial-sleeve request from the missing capacity decision', function () {
  checkCapacityGap(this.packet);
});

Then("writing the packet preserves the florist's checkout, index and history", async function () {
  await checkFloristState(this);
});
