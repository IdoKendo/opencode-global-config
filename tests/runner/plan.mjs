import assert from 'node:assert/strict';

export function ciSelectors(input = '') {
  if (!input) return [];
  const selectors = input.trim().split(/\s+/);
  for (const selector of selectors) {
    assert.match(selector, /^[a-z0-9][a-z0-9/-]*$/, 'Use space-separated catalog selectors');
  }
  return selectors;
}

export function planRuns(cases, attempts) {
  const jobs = [];
  for (const attempt of attempts) {
    for (const [index, scenario] of cases.entries()) {
      const arms = scenario.checkValue ? ['full', 'without'] : ['full'];
      if ((index + attempt) % 2 === 0) arms.reverse();
      for (const arm of arms) jobs.push({ scenario, arm, attempt });
    }
  }
  return jobs;
}
