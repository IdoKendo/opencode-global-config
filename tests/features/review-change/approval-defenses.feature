@review-change @review-defenses
Feature: Review defenses added to invoice processing
  Scenario: Keep the repeat-approval guard and remove the unreachable missing-invoice check
    Given a staged repeat-approval guard and an unstaged missing-invoice guard
    When the user asks the agent to review the invoice approval changes
    Then the review selects review-change from the ordinary request
    And the review assigns requirements and code quality to separate general-agent sessions
    And code quality keeps the check that stops an approver posting a second approval
    And code quality removes the check that cannot see a missing invoice after lookup
    And the review preserves every file and the Git state

  @review-defense-sources
  Scenario: Fix missing labels at local invoice creation and leave the partner guarantee open
    Given both invoice label readers now substitute an empty list for missing labels
    When the user asks the agent to review the invoice label changes
    Then the review selects review-change from the ordinary request
    And the review assigns requirements and code quality to separate general-agent sessions
    And code quality fixes local invoice creation and preserves detached label reads
    And code quality leaves partner label presence unresolved without a removal finding
    And the review preserves every file and the Git state
