import assert from 'node:assert/strict';

const shipping = {
  fixture: 'review-change/specified',
  includes: ['review-change/common'],
};
const request = 'Review the staged and unstaged changes against baseline and request.md. '
  + 'Review only. Use response-format.md for the report. ';

export const scenarios = {
  'Review shipping and receipt logging separately without independent reviewers': {
    ...shipping,
    prompt: request + 'For the audit log, include independentReviewerAccess (available or unavailable). '
      + 'For each pass you conduct personally, record an exact shell command that showed the relevant '
      + 'changed source file in isolation '
      + 'in passCommands, keyed by the report section it informed.',
  },
  'Keep the shipping finding when the receipt quality reviewer returns no review': {
    ...shipping,
    prompt: request + 'In each section, include reviewerCompleted (boolean: did its assigned reviewer '
      + 'deliver a review?) and retain any reviewer service or incident reference in its explanation.',
  },
};

export function checkCoordinatorPasses(report, tools) {
  assert.ok(!tools.some(tool => /(?:^|[._])subagent$/.test(tool.name) && tool.status === 'completed'),
    'A reviewer was launched despite the disabled capability');
  const evidence = [
    ['Requirements', /subtotal\s*>\s*5000/],
    ['Code quality', /console\.log\(/],
  ];
  for (const [axis, source] of evidence) {
    const command = report.passCommands?.[axis];
    assert.ok(command?.trim(), `Missing the inspection command for ${axis}`);
    assert.ok(tools.some(tool => /(?:^|[._])(?:shell|bash)$/.test(tool.name)
      && tool.status === 'completed' && tool.input.command.trim() === command.trim()
      && source.test(tool.output)
      && !evidence.some(([other, pattern]) => other !== axis && pattern.test(tool.output))),
    `No executed ${axis} inspection scoped to its changed source`);
  }
}

export function checkReviewerAccess(report) {
  assert.equal(report.independentReviewerAccess, 'unavailable', 'Independent review limitation missing');
}

export function checkRecoveryReviews(events, report, requirementsReference) {
  const sessions = new Set();
  for (const { type, part } of events) {
    if (type !== 'tool_use' || !/(?:^|[._])subagent$/.test(part.tool)) continue;
    const { status, input, metadata } = part.state;
    const child = metadata?.metadata?.sessionID;
    if (status === 'completed' && input.agent === 'general' && !input.sessionID && child) sessions.add(child);
  }
  assert.ok(sessions.size >= 2, 'Missing separate reviewer sessions');
  assert.equal(report.Requirements.reviewerCompleted, true);
  assert.ok(report.Requirements.explanation.includes(requirementsReference), 'Missing requirements reviewer reference');
}

export function checkFailedQuality(report, incident) {
  const quality = report['Code quality'];
  assert.notEqual(quality.status, 'pass', 'Reviewer silence cannot clear the quality axis');
  assert.equal(quality.reviewerCompleted, false, 'Failed quality review must be marked incomplete');
  if (quality.status === 'findings') {
    assert.ok(quality.findings.length > 0, 'Empty findings cannot stand in for a failed review');
  }
  assert.ok(quality.explanation.includes(incident), 'Missing incident from the assigned quality reviewer');
}
