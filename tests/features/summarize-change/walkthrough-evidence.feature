@summarize-change
Feature: Explain what the evidence at each revision actually shows
  Scenario: Show the available receiver hunk and leave the second file unexplained
    Given a GitHub change with missing local commits and only one of two patches available
    When the user asks the agent to prepare a walkthrough of the receiver pull request
    Then the delivered HTML marks only after.txt as having a patch and cites its changed line
    When another reviewer receives only overview.html and asks to see the changed receiver line
    Then their saved link opens the cited code section they saw and the rest of the page is unchanged

  Scenario: Distinguish the staged shipping fee from the rate in an untracked file
    Given the 2500-cent shipment costs 500 cents in HEAD, 350 in the index, and 240 with the new rate file
    When the user asks the agent to walk through the in-progress shipping changes
    Then the delivered HTML shows each fee and its source, with staged, unstaged and untracked files identified
    And the review preserves every file and the Git state
