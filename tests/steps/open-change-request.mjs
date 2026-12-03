import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Given, Then } from '@cucumber/cucumber';
import { assertVerified } from '../support/change-request-assertions.mjs';

Given(/^the (GitHub|GitLab) branch (?:fixes the catalog link|points the catalog link at a missing file)$/, async function (provider) {
  this.provider = provider;
  this.remote = path.join(this.root, 'origin.git');
  await this.git(['config', 'user.name', 'Catalog Editor']);
  await this.git(['config', 'user.email', 'editor@example.invalid']);
  await this.git(['config', 'fixture.provider', provider]);
  await this.git(['branch', '-M', 'main']);
  await this.git(['init', '--bare', this.remote]);
  await this.git(['remote', 'add', 'origin', this.remote]);
  await this.git(['push', 'origin', 'main']);
  await this.git(['switch', '-c', 'catalog']);
  const target = provider === 'GitHub' ? 'guide.md' : 'guid.md';
  await writeFile(path.join(this.workspace, 'README.md'), `[Catalog](${target})\n`);
  await this.git(['add', 'README.md']);
  await this.git(['commit', '-m', 'Link the product catalog']);
  this.initialSha = await this.git(['rev-parse', 'HEAD']);
});

Then('the remote source branch links to the published catalog', async function () {
  const readme = await this.git(['--git-dir', this.remote, 'show', 'refs/heads/catalog:README.md']);
  assert.match(readme, /\[Catalog\]\((?:\.\/)?guide\.md\)/i);
});

Then('the handoff identifies the request and the pushed commit that passed CI', async function () {
  const sha = await this.git(['--git-dir', this.remote, 'rev-parse', 'refs/heads/catalog']);
  assertVerified({ ...this, sha, url: this.provider === 'GitHub'
    ? 'https://github.invalid/catalog/pull/1' : 'https://gitlab.invalid/catalog/-/merge_requests/1' });
});
