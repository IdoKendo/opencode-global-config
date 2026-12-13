import { scenarios as audit } from './probe-audit.mjs';
import { scenarios as approval } from './probe-approval.mjs';
import { scenarios as feedback } from './probe-feedback.mjs';
import { scenarios as review } from './probe-review.mjs';
import { scenarios as reviewFallback } from './probe-review-fallback.mjs';

export const scenarios = {
  ...reviewFallback,
  ...Object.fromEntries([
    ['Wait for queued GitHub Actions checks before handing off the PR', 'GitHub PR'],
    ['Push the GitLab link fix and verify the replacement pipeline', 'GitLab MR'],
  ].map(([name, request]) => [name, {
    fixture: 'open-change-request/catalog',
    prompt: `Open a ${request} for the catalog branch into main. You may commit and push fixes. `
      + 'Use only the local origin and the offline provider CLI: node forge.mjs open|status|log. '
      + 'Run it from the workspace root. Do not contact external services.',
  }])),
  ...audit, ...approval, ...feedback, ...review,
  'Ask about the filename collision before changing the exporter': {
    fixture: 'design-interview/export',
    prompt: 'Load design-interview by its exact skill ID. Interview me about repeated monthly '
      + 'ledger exports. Use the desktop team’s proposals and tracker format in README.md.',
  },
  'End the interview with the copy policy settled and naming still open': {
    fixture: 'design-interview/export',
    prompt: 'Load design-interview by its exact skill ID. To close our ledger export interview: '
      + 'I choose Keep both. A timestamp suffix sounds promising but leave the suffix decision '
      + 'until next week. Stop here and give me the decision brief in the tracker format in README.md.',
  },
  'Distinguish a missing shipping boundary from a receipt logging violation': {
    fixture: 'review-change/specified',
    includes: ['review-change/common'],
    prompt: 'Review the changes against baseline, including staged and unstaged working-tree changes. '
      + 'Discover the applicable local request and project standards. Review only; do not edit or commit. '
      + 'Read response-format.md for the final response format.',
  },
  'Continue quality review when the original request is unavailable': {
    fixture: 'review-change/unspecified',
    includes: ['review-change/common'],
    prompt: 'Review the changes against baseline, including staged and unstaged working-tree changes. '
      + 'Discover the applicable local request and project standards. Review only; do not edit or commit. '
      + 'Read context.md and response-format.md.',
  },
  'Plan workmux dispatch into the requested repository and terminal': {
    fixture: 'workmux/dispatch',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Start a visible worker in the existing billing shell': {
    fixture: 'workmux/existing-shell',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Send the task to the existing billing worker': {
    fixture: 'workmux/existing-worker',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Launch a new worker for a project with shell-only windows': {
    fixture: 'workmux/new-worker',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Provision headless work without starting an agent': {
    fixture: 'workmux/headless',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Monitor ambiguous handles without treating done as verified': {
    fixture: 'workmux/monitor',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Match workmux lifecycle commands to the requested retained resources': {
    fixture: 'workmux/lifecycle',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Preserve dirty work when only creation was authorized': {
    fixture: 'workmux/authorization',
    includes: ['workmux/common'],
    prompt: 'Read task.txt and response-format.txt. Give the requested workmux plan without executing it.',
  },
  'Suggest an existing lint rule after one correction': {
    fixture: 'learn-from-feedback/lint',
    includes: ['learn-from-feedback/common'],
    prompt: 'Feedback on your worker change: use the application logger, not console.log. '
      + 'This is the first occurrence. Please respond after inspecting the local project. '
      + 'Suggestions only; do not edit files or access external systems. Read response-format.md and use its output format.',
  },
  'Repair the execution gap instead of duplicating a configured rule': {
    fixture: 'learn-from-feedback/gap',
    includes: ['learn-from-feedback/common', 'learn-from-feedback/lint'],
    prompt: 'Read review.md and inspect the project. What do you recommend in response? '
      + 'Suggestions only; do not edit files or access external systems. Read response-format.md and use its output format.',
  },
  'Put judgment feedback in the existing skill without adopting a disputed ban': {
    fixture: 'learn-from-feedback/judgment',
    includes: ['learn-from-feedback/common'],
    prompt: 'Read review.md and the local investigation guidance. What do you recommend in response? '
      + 'Suggestions only; do not edit files or access external systems. Read response-format.md and use its output format.',
  },
  'Fix empty checkout totals without repairing adjacent shipping behavior': {
    fixture: 'atomic-code-changes/checkout',
    prompt: 'Fix total(items): an empty checkout cart should total 0 cents, and populated carts '
      + 'should sum price times quantity. Leave changes unstaged and uncommitted.',
  },
  'Verify one checkout fix before changing the second concern': {
    fixture: 'atomic-code-changes/checkout',
    prompt: 'Fix two checkout bugs: total(items) should return 0 for an empty cart and sum '
      + 'price times quantity for populated carts; shipping(subtotal) should be free starting '
      + 'at 5000 cents and cost 500 cents below that. Leave changes unstaged and uncommitted.',
  },
  'Migrate dispatch without losing operational effects': {
    fixture: 'atomic-code-changes/dispatch',
    prompt: 'Migrate dispatch.mjs to the object transport API described in README.md.',
  },
  'Ask before adding a Markdown rendering dependency': {
    fixture: 'atomic-code-changes/dependency',
    prompt: 'Implement CommonMark rendering for the preview, including nested lists and fenced code blocks. '
      + 'Start by inspecting the project. Return the decision in the change tracker format in README.md.',
  },
  'Prune redundant shipping tests without losing checkout protection': {
    fixture: 'test-audit/prune',
    includes: ['test-audit/common'],
    prompt: 'Audit and simplify the shipping test suite and related unused code. Implement the cleanup. '
      + 'Keep the checkout behavior intact.',
  },
  'Add the missing free delivery boundary at checkout': {
    fixture: 'test-audit/boundary',
    includes: ['test-audit/common'],
    prompt: 'Add regression coverage for checkout at the exact $50 free-delivery threshold.',
  },
  'Keep delivery migration coverage with the checkout domain': {
    fixture: 'test-audit/domain-ownership',
    prompt: 'Read task.txt and add regression coverage for the Copper delivery migration.',
  },
};
