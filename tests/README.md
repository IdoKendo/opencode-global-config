# Skill value evaluations

Run `npm run eval:list` to see the selected model, cases, expected outcomes and run count.
This command makes no model calls. The [runner](evals/run.mjs) uses the same
[feature catalog](features/) for listing and execution.

## Run locally

Use Node.js 26, Python 3.9 or later, Git, a POSIX shell and OpenCode 2.5.0. Install the
[dependencies](../package.json) with `npm install`. For a live run, sign in to OpenCode or
set `OPENAI_API_KEY` in the environment. The default model is `openai/gpt-6.3-astra`.

```sh
npm run test:agents:controls        # Offline checks of the graders and harness
npm run eval:list                  # Show all active comparisons
npm run eval:skills -- --preflight # Check both configurations without inference
npm run eval:skills -- A1          # Run one case by ID
npm run eval:skills                # Run the full catalog
```

To explore another model, set `AGENT_TEST_MODEL` to its provider/model ID.
Keep results for different models separate.

## Read the evidence

Each case runs three times with all instructions and three times without the target.
For [guidance cases](features/agents/shift.value.json), `section` names a level-two heading
in [AGENTS.md](../AGENTS.md). Only that section is removed. Both sides keep all skills.
For other cases, the runner removes only the target skill.
Both sides get the same request and a fresh copy of the task. The runner alternates the
launch order. The [profile](evals/profile.mjs) checks which skills OpenCode can see.
It omits user MCP settings. Use trusted inputs only. The profiles do not isolate host commands.

Open `report.html` at the printed path. See `report.json` for each check and its result.
The run directories contain the answers, traces, workspace copies and diffs. Keep them private.

The [scorer](evals/score.mjs) requires **three task wins and no candidate failures**.
Loading a skill does not earn a win. Missing a required skill blocks acceptance.
A tie, loss, error or incomplete comparison blocks the run. Keep failed attempts as evidence.
If a case ties, remove it from the active catalog and reassess the skill.
These selected regressions show where a skill helped. They do not measure how often it helps.

## Add a case

1. Reproduce an observed failure on a private fixture. Verify that the accepted fix passes.
2. Compare both configurations. Inspect the answers and diffs for valid alternative solutions.
3. For a repeatable win, add a sanitized `features/<skill>/<case>.value.json` file.
   The directory names the target. Give the case a unique `id`. Use `given` for context,
   `when` for the user request and `then` for the expected outcome. Only the grader sees `then`.
4. For an exact edit, follow [this example](features/atomic-code-changes/follow-up.value.json)
   and its [snapshots](fixtures/atomic-code-changes/follow-up/). For other outcomes, use
   `check` to name a `module.factory` in [evals/](evals/). Check observable results.
   Add passing and failing [controls](controls/) for the grader.
5. Run the full catalog against the final skill set. Check the evidence before keeping the case.

## Private replay

Keep historical inputs and `AGENT_TEST_ARTIFACTS` outside the repository.
Export three trusted text directories beside a private JSON file. Exclude `.git`, links,
credentials and unrelated files. Use the same file paths in each directory.

In the JSON array, give each case an `id`, target `skill` and `prompt`. Include only context
available before the error. Specify directory names for `baseline` (HEAD), `staged` (index
and initial files) and `expected` (accepted final files). For reviews, use `staged` as the
expected directory and add a `rubric` for [blind review](#blind-review).

To isolate one instruction, set `contrast.omit` to a unique passage in the target skill.
To trial new guidance, set `contrast.append` to the proposed paragraph instead.
Both arms must load the skill. Only the isolated control loses the passage, or only
the isolated candidate receives the proposal. See the [review study](experiments/review/).

Set `CASES` to the JSON path. Run `npm run eval:skills -- --replay "$CASES"`.
The [snapshot checks](evals/replay.mjs) require an unchanged HEAD and index, exact contents
and permissions, and no delegation. Include the delegation limit in the prompt.

### Blind review

When prose needs review, the runner exits with a nonzero status and prints the path to
`answers.json`. Give the reviewer only that file. It hides the run conditions.

Save `labels.json` beside it. Copy the `run` value and supply one verdict per anonymous key:
`{"run":"…","verdicts":{"A1":{"pass":true,"evidence":"…"}}}`.
Cite the decisive fact or omission. Accept equivalent wording. Use `null` to abstain.
Set `RUN_DIR` to the printed directory. Run `npm run eval:skills -- --score "$RUN_DIR"`.
Missing decisions block scoring. Calibrate prose judgments before relying on them.

## GitHub Actions

[Quality Gates](../.github/workflows/quality-gates.yml) checks the catalog and graders offline.
[Agent Evaluation](../.github/workflows/agent-evaluation.yml) installs the runtime on a fresh
runner. Set the `OPENAI_API_KEY` repository secret for a credential with access to the model.

For a manual run, select **Run workflow** and enter the OpenAI model ID.
For pushes to `main`, set `AGENT_TEST_LIVE_ENABLED` to `true`. The `AGENT_TEST_MODEL`
repository variable overrides the push default. The job summary and artifact show the model
and each comparison. Other models produce exploratory results.
