# Agent integration tests

Run the repository's agent configuration against isolated task fixtures.
[Features](features/) define the expected behavior; [controls](controls/) check the assertions.

## Run locally

Run from the repository root with its npm dependencies installed, Node.js, Git, and a POSIX shell.
The local change collector controls also use Python 3.9 or later.
The [HTML renderer](../skills/summarize-change/render.mjs) uses Node.js and Handlebars.
See [package.json](../package.json) and the
[CI setup](../.github/workflows/quality-gates.yml) for dependencies and runtime versions.

With [Ratchet v0.1.4](https://github.com/itsthecsguy/ratchet/releases/tag/v0.1.4) on `PATH`,
run `npm run quality:guidance` to lint [AGENTS.md](../AGENTS.md) and the [skills](../skills/).
This excludes archived test workspaces under `logs/`. The live scenarios check agent behavior.

```sh
# Check assertions without model calls.
npm run test:agents:controls

# Check scenario discovery and step bindings.
npm run test:agents -- --dry-run

# Run live scenarios with a model available to your account.
AGENT_TEST_MODEL=openai/gpt-6.2-astra npm run test:agents
```

Live runs need OpenCode V2 on `PATH`, authenticated provider access,
and any configured integrations.
They use real credentials and incur normal model usage. Replace the example model as needed.
A dry run checks bindings; it does not test agent behavior.

Use `--tags` or `--name` to select cases.
Find their current values in the [feature files](features/).
The npm command definitions live in [package.json](../package.json).

## Skill evaluations

Start with [features/](features/). Each skill directory can contain two kinds of checks:

| File | Question | Command |
| --- | --- | --- |
| [`.value.json`](features/atomic-code-changes/follow-up.value.json) | Does the skill make the task succeed where the same model fails without it? | `npm run eval:skills` |
| [`.feature`](features/atomic-code-changes/atomic.feature) | Does the configured agent meet a behavior contract? | `npm run test:agents` |

Run `npm run eval:list` to see the active value cases without model calls. Use
`npm run eval:skills -- --preflight A1` to check setup or `npm run eval:skills -- A1` to run it.
The [catalog](evals/replay.mjs) reads the same files for listing and execution.
`given` supplies prior context. `when` supplies the request. Only the evaluator sees `then`.
The [matching fixture](fixtures/atomic-code-changes/follow-up/) provides the baseline, staged
files and accepted result. Use private replay to test new cases before adding them here.

Each case runs three times with all instructions and three times without the target.
For [guidance cases](features/agents/shift.value.json), `section` names a level-two heading
in [AGENTS.md](../AGENTS.md). Only that section is removed. Both sides keep all skills.
For other cases, the runner removes only the target skill.
The [runner](evals/run.mjs) uses `openai/gpt-6.3-astra` by default. Use Node.js 26 and OpenCode 2.5.0.
Run `npm run eval:controls` to check the graders offline.

Open the printed `report.html` path for results. The adjacent `report.json` contains the
per-check reasons. Each run directory holds a trace, execution receipts, workspace and diff.
The [scorer](evals/score.mjs) separates routing from task success. A missed required skill
blocks the candidate even if the answer is correct. It cannot count as a gain over removal.
Require three wins and zero candidate failures to keep a case. A tie blocks the run.
Keep all attempts in the report. This selected suite checks known benefits. It cannot estimate
how often the skills help across all tasks.

The [profile](evals/profile.mjs) copies repository skills into a temporary configuration.
It uses the provider login and omits user MCP settings. This is configuration isolation,
not an OS sandbox. Use trusted fixtures. Keep raw traces local.

### Blind review

The runner checks code, Git state, tool use and routing directly. When prose needs review,
it exits with a nonzero status and prints the path to `answers.json`.

1. Give the reviewer only `answers.json`. It shuffles the answers and omits the run conditions.
2. Save `labels.json` beside it. Copy the `run` value and supply one verdict per anonymous key.
   Use this structure: `{"run":"…","verdicts":{"A1":{"pass":true,"evidence":"…"}}}`.
   Cite the decisive fact or omission. Accept equivalent wording. Use `null` for `pass` to
   abstain and leave the comparison unresolved.
3. Run `npm run eval:skills -- --score "$RUN_DIR"` with `RUN_DIR` set to the printed directory.
   This joins the labels to the original checks without another model call.

The report links to graded evidence. Missing decisions block scoring. A correct answer cannot
cancel a routing or process failure. Calibrate prose judgments before qualification.

### Historical replay

Use [replay cases](evals/replay.mjs) for local reviews and edits with one correct file state.
First, verify that the original failure fails the check and the accepted correction passes.
Keep the private inputs and `AGENT_TEST_ARTIFACTS` outside the repository.

1. Export three trusted text directories beside a private JSON file. Exclude `.git`, links,
   credentials and unrelated files. Use the same file paths in each directory.
2. In the JSON array, give each case an `id`, target `skill` and `prompt`. Include only context
   available before the error. Specify directory names for `baseline` (HEAD), `staged` (index
   and initial files) and `expected` (accepted final files). For reviews, use `staged` as the
   expected directory and add a `rubric` for [blind review](#blind-review).
3. Set `CASES` to the JSON path. Run `npm run eval:skills -- --paired --replay "$CASES"`.
   Add `--preflight` to check setup first.

The [checks](evals/replay.mjs) require an unchanged HEAD and index, exact file contents and
no delegation. Include the delegation limit in the prompt. Record any missing context and
distinguish the original request from new questions about the same defect.

## Test sources

| Source | Purpose |
| --- | --- |
| [features/](features/) | Scenarios and tags, grouped by skill |
| [fixtures/](fixtures/) | Task inputs and executable checks |
| [steps/](steps/) | Step definitions and assertions |
| [controls/](controls/) | Positive and negative tests of the assertions |
| [support/scenarios.mjs](support/scenarios.mjs) | Scenario names, task prompts, and fixture mappings |

## Add or update a scenario

Use Node.js for executable fixtures and checks. Do not add another language runtime.

1. Add the scenario and its supporting files to the owning skill suite, following nearby examples.
2. Register its exact name, task prompt, and fixtures in the [scenario map](support/scenarios.mjs).
3. Reuse or extend the fixtures and step definitions.
   Keep expected outcomes out of the agent prompt.
4. Add positive and negative controls for new assertions, then run the relevant checks.

Check the outcome at its source: run the changed code, inspect the file or Git state, or compare
the reported measurement with the fixture. A requested JSON field is a format contract; its
presence does not make its value correct. For prose, include a passing paraphrase and a failing
answer that uses the expected terms but makes the wrong claim. Match exact text only when the
spelling, command, or format is part of the requirement.

## Runtime and evidence

The [harness](support/harness.mjs) defines configuration, environment settings, execution, and
artifact handling. [Lifecycle hooks](support/hooks.mjs) connect it to Cucumber.
Use the artifact path printed by the runner to inspect results and traces.

The harness links the current repository configuration into temporary workspaces
(`support/harness.mjs:13`). Keep that configuration stable during a run.
Task files are isolated; configured tools and credentials remain available.

## Continuous integration

- [Quality Gates](../.github/workflows/quality-gates.yml): strict Ratchet lint, offline controls,
  and binding checks on pull requests and pushes to `main`.
- [Agent Evaluation](../.github/workflows/agent-evaluation.yml): live runs and uploaded evidence.
  See its inputs, secrets, variables, and steps for model selection, runtime versions, MCP settings,
  and artifact retention.
