# Standalone behavior and skill value evaluations

Each directory under `evals/<skill>/<scenario>/` owns one task. Its `eval.json`
defines the request and one or more comparisons. The [runner](runner/run.mjs)
discovers them for listing, local runs and CI. `integration/` contains direct
tests of repository tools.

## Run locally

Use a Git checkout, Node.js 26, Python 3.9 or later, Bash and OpenCode 2.5.0.
Run `npm ci`. The default model
is `groupLead` from `models.json`. Set `AGENT_TEST_MODEL` to try another OpenAI model.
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
npm run eval:negative -- --list                # Preview near-miss tasks
npm run eval:negative -- --preflight           # Check the target skills are available
npm run eval:negative -- test-audit            # One negative control
npm run eval:negative                          # All controls, full profile only
npm run eval:value                             # Active paired comparisons
npm run eval:value -- --repeats 10 test-audit/preference
npm run eval:combined -- --list                # Preview deduplicated task and judge counts
npm run eval:combined -- agents/shift agents/dispatch
npm run eval:value -- review-change            # Active comparisons for one skill
npm run eval:value -- review-change/hidden-diff
npm run eval:value -- --experimental           # Experimental comparisons only
npm run eval:value -- --experimental review-change/receipt-release  # Both variants
npm run eval:value -- --experimental review-change/receipt-release/evidence-only
```

Listing makes no model calls. Use `--repeats N` for 1–20 initial attempts per case
(default 3). A value attempt runs both profiles. A behavior attempt runs only
the full profile. Preflight prepares each distinct profile once per case.
The run count covers task executions. Automatic grading adds one call per
batch of up to six answers per rubric. Use `--manual` to grade prose yourself.
Only `active` comparisons run by default in value mode.

## Workmux model upgrades

Edit `models.json`. `groupLead` selects personal sessions and the default eval model.
`teamLead` selects new Workmux workers. `engineer` selects `general` and `explore`.
Use a `provider/model` ID from `opencode models`.
Run `npm run models:sync` to update `opencode.json`. Include both files in the change.
Run `node --test tests/integration/workmux.test.mjs` to check routing offline.
Check `opencode debug agents` for the resolved subagent models after reloading.
Existing sessions retain their selected model.

To test a new group lead against the dispatch scenario, run:

```sh
npm run eval:behavior -- --repeats 1 workmux/dispatch
```

This spends one model call. Historical baselines stay pinned to the model that produced them.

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

`eval:combined` takes the union of active value cases and behavior cases.
For a shared case, one full-profile execution feeds both decisions per
attempt. Only value cases need a control. Both gates must pass. For example,
three ties can pass behavior while blocking value. The JSON report separates
`outcomes` (behavior) from `valueResults`.

## Negative routing controls

Each active whole-skill comparison has one related task outside the skill's intended scope.
`tests/negative/cases.json` holds the prompts and expected answers. Only the corresponding skill directory becomes the fixture.
The full profile keeps the target skill available. A completed load of that skill fails routing even with a correct answer.
Other skill loads appear in `rows[].loaded` but do not count as target activations.
The grader checks the trimmed answer, file contents and modes, Git index and HEAD.
Answers are case-sensitive unless a control sets `ignoreCase` for a term such as "warehouse time".
It also rejects direct delegation and web search or fetch calls.

The report divides target activations by graded attempts and lists ungraded attempts separately.
Any failed or missing attempt blocks the suite. Three attempts across 11 controls require 33 runs and no model judge.
This measures false activation on selected prompts, not everyday routing precision or the causal effect of loading a skill.
These controls run separately from behavior, value, combined and baseline comparisons.

## Calibrate graders

```sh
npm run eval:calibrate                                    # Offline checks and judge batch count
npm run eval:calibrate -- --live                          # Subscription judge only
npm run --silent eval:calibrate -- --sheet > "$PRIVATE/answers.json"
npm run eval:calibrate -- --score "$PRIVATE/labels.json"  # Offline blind review
```

The offline command runs the hidden-diff and seat-policy checks against their labeled regression examples.
It validates synthetic excerpts for all active named rubrics. It does not call a model.
`--live` uses the evaluation judge and `AGENT_TEST_MODEL` with the usual subscription default.
Each `calibration*.json` file beside a prose scenario supplies one batch of up to six excerpts.
Every named criterion needs both passing and failing references across its batches.
The judge receives the original prompt, the selected rubric criteria and the excerpts without reference decisions.

For independent review, give the reviewer only the exported sheet. Use the named `labels.json` format below.
Copy the sheet's `run` digest. A changed sheet invalidates earlier verdicts.
Review disagreements before changing reference labels, grader code or guidance.
These synthetic development examples measure agreement, not accuracy on real work or a held-out human benchmark.

Failure precision counts correct flags among all flags. Recall counts detected failures among reference failures.
False rejections count flagged valid answers. False accepts count invalid answers marked valid.
An abstention on a failure reduces recall. A dash indicates an empty denominator.
Any disagreement or abstention exits nonzero. Calibration does not update live evaluation results or baselines.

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
  Before activation, define a named rubric and an `effect` object. Assign every rubric criterion exactly once.
  `primary` names the intended improvement. `guardrails` identify regressions to watch. `secondary` tracks related observations.
  Only `primary` is required and must contain at least one criterion.
  See [conflicting requirements](evals/review-change/conflicting-requirements/eval.json).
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

Instruction effects compare each named criterion in attempt order. A win means only the configured answer passed that criterion.
Both answers can fail the task for different reasons. An invalid pair yields unresolved effects.
These labels stay outside the blind judge prompt and do not change acceptance.
`eval:compare` applies current catalog roles to matching rubrics, including older runs. Treat those classifications as retrospective.

The configured reliability line counts the first `k` full-profile attempts per case (`k` is `--repeats`).
`pass@k` counts cases passing at least once. `pass^k` counts cases passing every time.
The attempt rate counts individual passes across those cases. A pass includes routing, scope, process and task checks.
These are observed results, not predictions. Missing or unresolved initial attempts make the summary unavailable.
Tie extensions still affect acceptance but do not change these metrics.
Use `npm run eval:compare -- "$RUN_DIR"` to calculate them offline for compatible saved runs.

In value mode, the runner alternates launch order across fresh pairs. The [scorer](runner/score.mjs)
requires at least one win per case. Every other pair must be `both pass`.
With three initial attempts, automatic active value and combined runs extend all-pass ties once.
If only ties block acceptance, each tied case gets exactly three more pairs (attempts 4–6).
All six pairs count, including all six configured runs for shared behavior cases.
Each extension costs six agent runs and one additional judge call for a prose rubric.
The runner keeps the first verdicts and grades only new answers.
Other repeat counts, manual grading, experimental comparisons and private replays use fixed samples.
If every pair still passes both profiles, the case shows no added value and blocks acceptance.
Any loss, `both fail`, unresolved pair, candidate failure or incomplete run also blocks.
Loading a skill earns no task credit.

Open `report.html` at the printed path. `report.json` contains per-check results.
Keep traces, workspace copies, answers and diffs private. Store results outside
scenario directories. Set `AGENT_TEST_ARTIFACTS` to override `logs/skill-evals/`.
The `metrics` table groups reported parent input, cached reads, output and
duration by case and profile, including automatic judge calls. Each shared
run counts once. Durations sum concurrent calls and can exceed elapsed time.
Unknown counts are not zero. Token counts are not a billing statement.
For each case and profile, `contextPerSuccess` and `msPerSuccess` include failed attempts and exclude judges.
They divide total input plus cached reads and summed milliseconds by task passes, rounded to whole units.
Routing and process checks still gate acceptance separately. Zero passes yields "—"; unresolved tasks or missing measurements yield "unknown".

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
abstain. Missing verdicts block scoring. Run `npm run eval:value -- --score "$RUN_DIR"`.

## Offline regression baselines

Use the directory printed by a finished catalog run. Keep `report.json` and each
attempt's `metadata.json` and `trace.jsonl` together. Both commands run offline.

```sh
npm run eval:compare -- "$RUN_DIR"    # Read-only, selected scenarios only
npm run eval:baseline -- "$RUN_DIR"   # Explicitly replace selected reference values
```

Only runs recorded from a clean Git checkout with current scenario definitions can update baselines.
Dirty runs remain available for comparison. Cleaning the checkout later does not qualify an old run.
Compare before updating. Review the diff in `tests/baselines/` before committing a new
reference. For overlapping behavior and value cases, use `eval:combined` to record both.
A targeted update preserves all other scenarios. A failed comparison never updates the file.

- **PASS (0):** All selected cases meet their existing behavior and value gates.
- **WARN (0):** Median context or step count grew by more than 20%, or a new skill loaded.
  Investigate the traces before acting. Three attempts are a small sample.
- **FAIL (1):** A gate failed, execution was invalid, or the input could not be verified.
  Failures take priority over missing comparisons.
- **NOT COMPARABLE (2):** No matching model baseline, runtime, scenario fingerprint or suite.
  For a new model, establish its own baseline after reviewing its results.

Medians use configured attempts only. Context is the median of each attempt's input plus
cached reads. Steps count parent model responses, including the final answer. `ms` measures
elapsed task time. Judge and control usage is excluded. Pair counts still use both arms.
Skill counts measure attempts that loaded each skill. A warning alone does not establish
a regression or a billing change.

New reports fingerprint `eval.json`, scenario-local runtime modules and fixture data.
Shared runner changes require separate review. The configuration hash records what ran;
it can differ from the baseline because the guidance itself is under evaluation.
Only active synthetic catalog cases are eligible. Keep private replays, prompts, traces,
answers, grading evidence and individual attempts out of baseline files.

The provisional Astra baseline uses 17 passing P6 cases and the separate successful
walkthrough rerun. The recorded revisions were dirty. The profile hashes distinguish
the two runs. These reports predate definition hashes, so their fingerprints use the
then-current catalog and saved fixture hashes. Legacy reports are comparison-only.
Replace provisional entries with newly measured results as each case is revisited.

## Private replay

Keep historical inputs and `AGENT_TEST_ARTIFACTS` outside the repository. Export
three trusted directories beside a private JSON file. Use the same file paths
in each. Exclude `.git`, links, credentials and unrelated files.

Supply a JSON array of objects with `id`, `skill`, `prompt`, and directory names
for `baseline`, `staged` and `expected`. Include the no-delegation limit in the
prompt. For reviews, use `staged` as `expected` and supply a `rubric`. Private
replays retain manual grading and support `contrast.omit` or `contrast.append`
for literal passages. Run `npm run eval:value -- --replay "$CASES"`.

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
