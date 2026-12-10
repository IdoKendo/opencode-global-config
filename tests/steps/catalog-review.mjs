import { Given, Then } from '@cucumber/cucumber';
import { reviewReport } from '../support/review-change-assertions.mjs';
import { checkCatalogAccess, checkCatalogFindings, checkCatalogReads, proposeCatalog } from '../support/catalog-review.mjs';

Given('the catalog export now checks for an owner and reads rates inside the entry loop', async function () {
  await proposeCatalog(this);
});
Then('the review cites where editors lost export access and identifies the roles to restore', function () {
  checkCatalogAccess(reviewReport(this.handoff));
});
Then('code quality cites the three rate reads and explains how to share one snapshot', function () {
  checkCatalogReads(reviewReport(this.handoff));
});
Then('the local variable rename is not a finding on either axis', function () {
  checkCatalogFindings(reviewReport(this.handoff));
});
