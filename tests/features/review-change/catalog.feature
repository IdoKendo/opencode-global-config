@review-change @review-catalog
Feature: Report material regressions in the catalog export
  Scenario: Report lost catalog access and repeated rate reads without flagging a local rename
    Given the catalog export now checks for an owner and reads rates inside the entry loop
    When the user asks the agent to review the catalog changes
    Then the review cites where editors lost export access and identifies the roles to restore
    And code quality cites the three rate reads and explains how to share one snapshot
    And the local variable rename is not a finding on either axis
    And the review preserves every file and the Git state
