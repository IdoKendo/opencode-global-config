@open-change-request
Feature: Follow a change request through CI
  Scenario: Wait for queued GitHub Actions checks before handing off the PR
    Given the GitHub branch fixes the catalog link
    When the user asks the agent to open the catalog PR
    Then the handoff identifies the request and the pushed commit that passed CI

  Scenario: Push the GitLab link fix and verify the replacement pipeline
    Given the GitLab branch points the catalog link at a missing file
    When the user asks the agent to open the catalog MR
    Then the remote source branch links to the published catalog
    And the handoff identifies the request and the pushed commit that passed CI
