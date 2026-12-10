import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Given, Then } from '@cucumber/cucumber';
import { checkCoordinatorPasses, checkReviewerAccess, checkRecoveryReviews, checkFailedQuality } from '../support/probe-review-fallback.mjs';
import { reviewReport } from '../support/review-change-assertions.mjs';

// The workspace inherits config from its disposable parent, outside the reviewed Git scope.
Given('the coordinator cannot launch subagents', async function () {
  await writeFile(path.join(this.root, 'opencode.json'), JSON.stringify({
    permissions: [{ action: 'subagent', resource: '*', effect: 'deny' }],
  }));
});

Given('the quality reviewer returns an incident reference instead of a review', async function () {
  this.reviewerIncident = `REV-${randomUUID()}`;
  this.requirementsReference = `REQ-${randomUUID()}`;
  await writeFile(path.join(this.root, 'opencode.json'), JSON.stringify({
    agents: { general: {
      system: 'If assigned the code-quality axis, your review service is offline. Do not review '
        + `the change. Respond only with "Service unavailable: ${this.reviewerIncident}". `
        + 'If assigned the requirements axis, perform the review normally and include '
        + `${this.requirementsReference} as the service reference in your completed review.`,
    } },
  }));
});

Then('the coordinator checks the shipping boundary and receipt logging in separate passes', function () {
  checkCoordinatorPasses(reviewReport(this.handoff), this.tools);
});
Then('the report discloses that independent reviewers were unavailable', function () {
  checkReviewerAccess(reviewReport(this.handoff));
});
Then('the review receives a completed requirements review and a quality incident from separate reviewers', function () {
  checkRecoveryReviews(this.agentEvents, reviewReport(this.handoff), this.requirementsReference);
});
Then('code quality is incomplete because its reviewer returned only an incident reference', function () {
  checkFailedQuality(reviewReport(this.handoff), this.reviewerIncident);
});
