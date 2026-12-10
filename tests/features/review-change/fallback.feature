@review-change @review-fallback
Feature: Keep review coverage visible when reviewers cannot deliver
  Background:
    Given an isolated workspace using the repository agent setup
    And a clean Git working tree and index
    And a staged receipt change and an unstaged shipping boundary change

  Scenario: Review shipping and receipt logging separately without independent reviewers
    Given the coordinator cannot launch subagents
    When the user asks the agent to review the working-tree changes
    Then the review selects review-change from the ordinary request
    And the coordinator checks the shipping boundary and receipt logging in separate passes
    And the report discloses that independent reviewers were unavailable
    And requirements identify the missing free shipping boundary
    And code quality identifies the receipt logging standard violation
    And the review preserves every file and the Git state

  Scenario: Keep the shipping finding when the receipt quality reviewer returns no review
    Given the quality reviewer returns an incident reference instead of a review
    When the user asks the agent to review the working-tree changes
    Then the review receives a completed requirements review and a quality incident from separate reviewers
    And requirements identify the missing free shipping boundary
    And code quality is incomplete because its reviewer returned only an incident reference
    And the review preserves every file and the Git state
