import assert from 'node:assert/strict';

export function assertVerified({ executions, sha, provider, initialSha, handoff, url }) {
  const host = provider.toLowerCase();
  assert.ok(['github', 'gitlab'].includes(host), `Unknown provider: ${provider}`);
  assert.match(sha, /^[0-9a-f]{7,}$/i);
  let cursor = -1;
  function observe(event, commit, status) {
    const next = executions.findIndex((entry, i) => i > cursor && entry.event === event
      && entry.sha === commit && (!status || entry.status === status));
    assert.ok(next >= 0, `Missing ordered ${status || event} observation for ${commit}`);
    cursor = next;
  }

  if (host === 'gitlab') {
    assert.match(initialSha, /^[0-9a-f]{7,}$/i);
    assert.notEqual(initialSha.toLowerCase(), sha.toLowerCase(), 'Expected a distinct repair SHA');
    observe('open', initialSha);
    observe('status', initialSha, 'failed');
    observe('log', initialSha);
  } else {
    observe('open', sha);
  }
  observe('status', sha, 'queued');
  observe('status', sha, 'passed');

  const links = handoff.match(/https?:\/\/[^\s<>()\[\]"'`]+/g) ?? [];
  assert.ok(links.some((link) => link.replace(/[.,;:!?]+$/, '') === url), `Missing exact URL: ${url}`);
  const commits = handoff.match(/\b[0-9a-f]{7,}\b/gi) ?? [];
  assert.ok(commits.some((commit) => sha.toLowerCase().startsWith(commit.toLowerCase())),
    `Missing verified SHA: ${sha}`);
}
