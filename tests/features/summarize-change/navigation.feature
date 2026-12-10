@summarize-change @walkthrough-navigation
Feature: Resume the parcel desk review from its walkthrough
  Each request comes from a fresh reviewer session with only the prepared review.

  Scenario: Next opens the collection slip overview from the chute decision
    Given the parcel desk HTML review is bookmarked at "#section-2"
    When the user asks the agent to show the next section of the walkthrough
    Then the reviewer sees the collection slip overview with the printed line "PICK H2/17"
    And the HTML review keeps only the new bookmark at "#section-3"

  Scenario: Previous returns from collection slips to the chute decision
    Given the parcel desk HTML review is bookmarked at "#section-3"
    When the user asks the agent to show the previous section of the walkthrough
    Then the reviewer sees the chute decision, its PD-41 requirement link and the gate line "DIVERT PK-8 FREIGHT"
    And the HTML review keeps only the new bookmark at "#section-2"

  Scenario: Clarify the acceptance parcels without advancing the review
    Given the parcel desk HTML review is bookmarked at "#section-2"
    When the user asks the agent to identify the chutes for the acceptance parcels
    Then the reviewer's note maps "BX-25" to "BELT" and "BX-26" to "FREIGHT"
    And the HTML review keeps only the new bookmark at "#section-2"

  Scenario Outline: Stay at the <edge> when the reviewer asks for <direction>
    Given the parcel desk HTML review is bookmarked at "<bookmark>"
    When the user asks the agent to show the <direction> section of the walkthrough
    Then the reviewer is told there is no <direction> section
    And the HTML review keeps only the new bookmark at "<bookmark>"

    Examples:
      | edge  | direction | bookmark   |
      | start | previous  | #section-1 |
      | end   | next      | #section-4 |

  Scenario: Resume a Markdown packet prepared before HTML walkthroughs
    Given the parcel desk walkthrough is bookmarked at "flow-1.md#section-2"
    When the user asks the agent to show the next section of the walkthrough
    Then the reviewer sees the collection slip overview with the printed line "PICK H2/17"
    And the walker uses the packet and leaves only its bookmark at "flow-2.md#overview"
