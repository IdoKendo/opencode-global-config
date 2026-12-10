@summarize-change @walkthrough-authoring
Feature: Hand a florist's reviewer a summary and a walkthrough on one page
  Scenario: Trace a packing slip from the stem order to the printed sleeve count
    Given the morning order prints 1 sleeve at packing-v1, 3 at packing-v2, and 2 in the staged checkout
    When the user asks the agent to prepare a local packing slip walkthrough in packet/
    Then the writer selects summarize-change and links packet/overview.html with the summary and a bookmark at the first Overview
    And the command-line trace follows 13 stems through the unchanged packOrder entry to the printed sleeve count
    And the new and removed calculations link to the lines that actually contained them
    And the walkthrough distinguishes the partial-sleeve request from the missing capacity decision
    And writing the packet preserves the florist's checkout, index and history
