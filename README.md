<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/logo-light.svg">
    <img alt="slonstack" src="./assets/logo-dark.svg" width="240">
  </picture>
</p>

<p align="center">
  <strong>An opinionated toolkit for agentic software engineering.</strong><br>
  Built on <a href="https://opencode.ai/">OpenCode</a>.
</p>

slonstack is my opinionated, daily OpenCode setup. It brings together the instructions I give
agents, the tools I use in the terminal, and the evaluations I run to see which
instructions actually help.

## A code review with slonstack

Start with a request like this:

> Review my branch against the ticket. Flag any missing requirements and show me where the code falls short.

The [review skill](skills/review-change/SKILL.md) checks requirements first,
then code quality. You can also ask for a [walkthrough](skills/summarize-change/SKILL.md)
that follows each flow through the code.

To see how slonstack evaluates reviews, explore the [review scenarios](evals/scenarios/review-change/).
The [evaluation runner](evals/README.md) can compare the same task with and without the skill.

## Explore the stack

| Directory or file | What's inside |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Ground rules for making changes, verifying results, and asking for approval. |
| [Skills](skills/) | Workflows for designing changes, auditing tests, and opening pull requests. |
| [Commands](commands/) | Shortcuts such as `/delete-comment` for reviewing and removing redundant comments. |
| [Plugins](plugins/) | Terminal add-ons such as session search, quota tracking, goal and skill sidebars, notifications, tmux and workmux status, clickable links, and right-to-left Hebrew support. |
| [Evaluations](evals/README.md) | Scenarios, grading criteria, and instructions for running comparisons locally. |

## Make it yours

This is a personal configuration. Start with one skill and read its `SKILL.md`
for tool requirements. Before adopting the full setup, review the
[OpenCode settings](opencode.json), [CLI settings](cli.json), and [model choices](models.json).

## License

[MIT](LICENSE)
