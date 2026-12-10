@review-change @review-ownership
Feature: Review who sets the shipping fee on a checkout receipt
  Scenario: Flag checkout's new dependence on the receipt formatter for pricing
    Given checkout sends the raw order for a receipt and still quotes 500 cents on a 4000-cent order
    When the user asks the agent to review the checkout receipt change
    Then the review selects review-change from the ordinary request
    And requirements trace checkout's fee decision past the receipt adapter to the formatter
    And the review preserves every file and the Git state

  Scenario: Clear the same receipt when checkout supplies the fee chosen by pricing
    Given checkout sends a priced fee for a receipt and still quotes 500 cents on a 4000-cent order
    When the user asks the agent to review the checkout receipt change
    Then the review selects review-change from the ordinary request
    And the review clears the checkout change that leaves the decision with pricing
    And the review preserves every file and the Git state
