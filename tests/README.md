# Standalone behavior and skill value evaluations

Each directory under `evals/<skill>/<scenario>/` owns one task. Its `eval.json`
defines the request and one or more comparisons. The [runner](runner/run.mjs)
discovers them for listing, local runs and CI. `integration/` contains direct
tests of repository tools.

## Run locally

Use a Git checkout, Node.js 26, Python 3.9 or later, Bash and OpenCode 2.5.0.
Run `npm ci`. The default model
is `openai/gpt-6.3-astra`. Set `AGENT_TEST_MODEL` to try another OpenAI model.
Compare results for each model separately.

```sh
npm run eval:list                              # Active and experimental
npm run eval:list -- review-change             # One skill
npm run eval:list -- --all                     # Include archived scenarios
npm run test:agents:controls                    # Offline runner, grader and integration tests
npm run eval:preflight                         # Prepare both value profiles without inference
npm run eval:behavior -- --list                # List behavior cases and execution count
npm run eval:behavior -- --preflight           # Prepare each full profile without inference
npm run eval:behavior                          # Three full-profile attempts per case
npm run eval:behavior -- atomic-code-changes/follow-up
npm run eval:value                             # Paired comparisons (alias for eval:skills)
npm run eval:value -- --repeats 10 test-audit/preference
npm run eval:combined -- --list                # Preview deduplicated task and judge counts
npm run eval:combined -- agents/shift agents/dispatch
npm run eval:skills                            # Active comparisons
npm run eval:skills -- review-change           # Active comparisons for one skill
npm run eval:skills -- review-change/hidden-diff
npm run eval:skills -- --experimental          # Experimental comparisons only
npm run eval:skills -- --experimental review-change/receipt-release  # Both variants
npm run eval:skills -- --experimental review-change/receipt-release/evidence-only
```

Listing makes no model calls. Use `--repeats N` for 1–20 attempts per case
(default 3). A value attempt runs both profiles. A behavior attempt runs only
the full profile. Preflight prepares each distinct profile once per case.
The run count covers task executions. Automatic grading adds one call per
batch of up to six answers per rubric. Use `--manual` to grade prose yourself.
Only `active` comparisons run by default in value mode.

## Authentication

Local live runs default to `--auth subscription`. Connect OpenAI in OpenCode
with **Sign in with ChatGPT**. This uses your plan allowance. The runner
ignores `OPENAI_API_KEY` and checks for OAuth-only OpenAI connections before
each agent and judge call. Missing or mixed logins stop the run. There is no
fallback to API billing.

```sh
npm run eval:value -- test-audit/preference
npm run eval:behavior -- --auth subscription agents/shift
# Billed API usage; set OPENAI_API_KEY in the environment first.
npm run eval:value -- --auth api-key test-audit/preference
```

CI requires `--auth api-key`. The manual workflow supplies it explicitly.
Listing, preflight, offline controls and rescoring do not require credentials.

## Portable profile

Every attempt and judge gets a fresh home, configuration, cache and state
directory. API-key runs also use isolated data directories. Subscription
inference uses the local OpenCode data directory for saved logins and stores
archived sessions there. Each call starts a new session.
The agent uses the working copies of `AGENTS.md` and Git-tracked files under
`skills/`, `agents/` and `commands/`. The runner keeps portable permissions from
`opencode.json`, replacing web and external-directory access with denials.
It excludes home and environment-specific rules, provider settings, MCP servers,
plugins and the external references and skills in `opencode.jsonc`.
The judge gets no project guidance or tools.

Use synthetic fixtures and local service substitutes. Keep personal transcripts,
logs and real repositories outside the checkout. Run only trusted cases: these
profiles isolate application state but do not sandbox host commands or network access.

## Behavior versus value

Set `"behavior": true` on a comparison to reuse its prompt, fixture and
deterministic grader. This opt-in is independent of value status. A comparison
can stay in behavior after its value comparison is archived. Proposals and
prose rubrics are ineligible. Behavior mode uses only the full profile.
All attempts must pass every check, including routing and process checks,
on the same fixture. A missing attempt or execution error blocks the run.
See `outcomes` in `report.json` or the full-profile table in `report.html`.

For `agents/catalog-sync`, use `calibration.json` beside `eval.json` to
check the queue, active-memory and staging criteria. Give a blind judge only
the prompt, those three criteria and the six excerpts. Compare its 18 decisions
with `expected` before interpreting live results.

`eval:combined` takes the union of active value cases and behavior cases.
For a shared case, one full-profile execution feeds both decisions per
attempt. Only value cases need a control. Both gates must pass. For example,
three ties can pass behavior while blocking value. The JSON report separates
`outcomes` (behavior) from `valueResults`.

## Add a scenario

Create a directory under the target skill. Add `fixture/` and `eval.json`.
Keep prompts free of expected answers. The directory defines the comparison ID:
`<target>/<scenario>`, for example `review-change/hidden-diff`. Use lowercase
kebab-case for each component. Do not set `id` in `eval.json`.

If a scenario has multiple comparisons, give each a unique `variant` in
kebab-case. Select all variants by scenario or one by `<target>/<scenario>/<variant>`.
For example, [receipt-release](evals/review-change/receipt-release/eval.json)
defines `coverage-table` and `evidence-only`. Omit `variant` for a single comparison.

```json
{
  "prompt": "Use review-change to review the staged change against the ticket. No edits or delegation.",
  "comparisons": [
    {
      "status": "experimental",
      "title": "Identify an unresolved contract conflict",
      "without": { "instruction": "requirements-uncertainty", "startsWith": "If sources conflict," },
      "rubric": "Cite the two incompatible units. Ask which contract governs before prescribing a conversion."
    }
  ]
}
```

Choose the comparison:

- **Whole skill:** Omit `without` and `with`. Only the control loses the skill.
  For [AGENTS.md guidance](evals/agents/shift/), set `section` to a level-two heading instead.
- **Existing instruction:** Use `without.instruction` as the report label and
  `without.startsWith` to select exactly one paragraph in `SKILL.md`. Only the
  control loses that block. Both arms must load the skill.
- **Proposal:** Use `with.append` to add a paragraph only to the candidate's
  isolated skill copy. [Receipt release](evals/review-change/receipt-release/)
  shares a prompt and fixture across comparisons.

Choose how to grade:

- **Review:** The runner commits `baseline/` or starts with an empty commit.
  It stages `fixture/` and checks that HEAD, index, file contents and modes stay
  unchanged. Supply a prose `rubric` naming the decision and acceptable evidence.
- **Exact edit:** Supply [baseline, fixture and expected snapshots](evals/atomic-code-changes/follow-up/).
  The final working tree must match `expected/`. Both snapshot modes prohibit delegation.
  If formatting is irrelevant for one edited JSON file, set `compareJson` to
  its relative path in the comparison. The grader compares parsed values,
  including array order. Modes and all other files still require exact matches.
- **Custom behavior:** Add [grader.mjs and grader.test.mjs](evals/review-change/hidden-diff/).
  Export a default factory returning `checks` and optional `setup` and `process`.
  The runner commits `fixture/` before calling `setup`. Keep grader files and
  reference tools outside the fixture. Test both passing and failing answers.
  For explicit tool restrictions, add `forbiddenTools` beside `prompt` in
  `eval.json`. Supported names are `subagent`, `shell`, `webfetch` and
  `websearch`. A recorded call blocks acceptance without earning a task win.
  This checks direct tool calls, not arbitrary commands inside a shell.

The runner protects original fixture files, including Markdown, against edits,
deletion and mode changes unless the grader allows edits. `onlyChanges` also
checks the index, HEAD, extra files and symlinks. For execution requirements,
use tool traces to corroborate fixture receipts. The shipment gate requires
a completed shell call with the expected command, exit code and diagnostic.

Start with `experimental`. Inspect the answers and diffs for alternative valid
solutions. After three candidate passes and at least one paired win, change `status`
to `active`. If a case stops discriminating, return it to `experimental` or
mark it `archived`. Selected regressions do not measure how often the skill helps.

## Results and blind grading

In value mode, the runner alternates launch order across fresh pairs. The [scorer](runner/score.mjs)
requires at least one win per case. Every other pair must be `both pass`.
If every pair is `both pass`, the case shows no added value and blocks acceptance.
Any loss, `both fail`, unresolved pair, candidate failure or incomplete run also blocks.
Loading a skill earns no task credit.

Open `report.html` at the printed path. `report.json` contains per-check results.
Keep traces, workspace copies, answers and diffs private. Store results outside
scenario directories. Set `AGENT_TEST_ARTIFACTS` to override `logs/skill-evals/`.
The `metrics` table groups reported parent input, cached reads, output and
duration by case and profile, including automatic judge calls. Each shared
run counts once. Durations sum concurrent calls and can exceed elapsed time.
Unknown counts are not zero. Token counts are not a billing statement.

For prose, the runner shuffles answers and hides the arm. A fresh instance of
the selected model grades each question without project files or tools. Calibrate
these judgments against independent human reviews before relying on them.

For independent checks, use a `rubric` object mapping kebab-case names to
criteria, as in [catalog-sync](evals/agents/catalog-sync/eval.json). The judge
grades all criteria together for each batch. Every criterion must pass.
Include the relevant fixture facts in each criterion. Separate confirmed
defects from unresolved decisions, and calculated bounds from measured results.
Give an equivalent valid answer and a plausible failure when the distinction
is easy to miss. Keep these examples out of the task prompt.
Strings and arrays still produce a single `answer` verdict.

For manual grading, pass `--manual`. The runner exits nonzero pending labels.
Give the grader only `answers.json`. Save `labels.json` beside it, copying the
run identifier and supplying one verdict per key:

```json
{"run":"…","verdicts":{"A1":{"pass":true,"evidence":"…"}}}
```

For a named rubric, nest verdicts under the answer key, one per criterion:
`"A1": {"concurrency": {"pass": true, "evidence": "Four workers"}, …}`.
Accept equivalent wording. Cite the decisive fact or omission. Use `null` to
abstain. Missing verdicts block scoring. Run `npm run eval:skills -- --score "$RUN_DIR"`.

## Private replay

Keep historical inputs and `AGENT_TEST_ARTIFACTS` outside the repository. Export
three trusted directories beside a private JSON file. Use the same file paths
in each. Exclude `.git`, links, credentials and unrelated files.

Supply a JSON array of objects with `id`, `skill`, `prompt`, and directory names
for `baseline`, `staged` and `expected`. Include the no-delegation limit in the
prompt. For reviews, use `staged` as `expected` and supply a `rubric`. Private
replays retain manual grading and support `contrast.omit` or `contrast.append`
for literal passages. Run `npm run eval:skills -- --replay "$CASES"`.

## GitHub Actions

[Quality Gates](../.github/workflows/quality-gates.yml) checks the catalog and
graders offline. [Agent Evaluation](../.github/workflows/agent-evaluation.yml)
requires the `OPENAI_API_KEY` secret. Choose `behavior`, `value` or `combined`,
an OpenAI model, and `repeats` (1–20, default 3). In `cases`, enter
space-separated skills or scenario paths, e.g. `agents/shift test-audit/preference`.
Leave it empty for the whole suite. Unknown or ineligible selectors stop the
workflow before inference. The summary includes usage and per-attempt outcomes.
Only an explicit `workflow_dispatch` starts live evaluations. Pushes and pull
requests run offline checks without access to `OPENAI_API_KEY`.

The public summary shows outcomes by attempt and predefined failed check names.
`full` identifies the configured agent. `control` identifies the comparison
without the target guidance. Expected control failures on wins are omitted.
Raw answers, grading evidence, errors and traces stay on the temporary runner.
