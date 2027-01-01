# Agent behavior and instruction value evaluations

This harness runs real OpenCode sessions against reproducible scenarios.
It measures the effect of `AGENTS.md` and the skills in `skills/`. It answers five independent questions:

| Question | Evidence |
| --- | --- |
| Correctness: does the configured agent complete the task? | Behavior suite, mandatory checks |
| Reliability: does it succeed on every attempt? | pass@k, pass^k, attempt pass rate |
| Incremental value: does the guidance beat its absence? | Paired configured and control executions |
| Routing: does the agent load the right skills, and only those? | `load`/`avoid` checks, negative controls |
| Efficiency: what does the guidance cost? | Context, model interactions, tool calls, duration per success |

To write scenarios, see [AUTHORING.md](AUTHORING.md).

## Quick start

```sh
npm ci
npm run eval -- validate                              # offline: catalog, comparison targets, calibration sets
npm run eval -- list --suite combined --experimental  # offline: what would run
npm run eval -- preflight --experimental              # profiles, fixtures and skill catalogs, without inference
npm run eval -- run --suite behavior --dry-run        # plan and cost preview
npm run eval -- run --suite behavior                  # live, local subscription login
npm run eval -- compare logs/evals/<run>              # offline comparison with the model baseline
npm test                                              # offline quality gate (also runs in CI)
```

`npm run eval -- <command>` runs `node evals/runner/cli.mjs <command>`. Every command accepts `--help`.

## Evaluation modes

| Mode | Command | Eligible cases | Execution | Acceptance |
| --- | --- | --- | --- | --- |
| Behavior | `run --suite behavior` | Scenarios with `behavior = true`, any lifecycle | Configured profile | Every attempt passes every mandatory check |
| Value | `run --suite value` | Active comparisons (`--experimental` adds experimental ones) | Paired configured and control | At least one win; every other pair a both-pass tie |
| Negative routing | `run --suite negative` | `evals/negative/**` | Configured profile with the target skill installed | Every attempt passes and avoids the target |
| Combined | `run --suite combined` | Behavior plus active value, deduplicated | Shared configured executions | Behavior and value decided independently |
| Regression | `run --suite regression` | Same as combined | Same as combined | Same as combined |
| Development | `run --suite development` | Experimental comparisons of the dedicated development scenarios | Paired | Same as value (exploratory) |
| Calibration | `calibrate --mode judge|manual` | Scenarios with `calibration.toml` | Graders only | Zero disagreements |
| Preflight | `preflight` | Any suite selection | No inference | Every profile, fixture and catalog verifies |
| Comparison | `compare <run>` | A saved run | Offline | PASS, WARN, FAIL or NOT COMPARABLE |

Selectors narrow a suite: a target (`review-change`, `agents-md`), a scenario ID
(`review-change/hidden-diff`) or a case key (`agents-md/incident-handoff#proposal-impact`).
`--variant <name>` selects comparison variants.
`list --archived` shows archived comparisons for inspection. Archived comparisons never run.

Common options: `--repeats 1–20` (default 3), `--model provider/model` (default `groupLead` in
`models.json`), `--auth subscription|api-key`, `--concurrency 1–8` (default 3),
`--timeout 10–1800` seconds (default 180, overridable per scenario), `--judge-model`, `--manual`,
`--out DIR` (default `logs/evals`), `--dry-run`. Unknown selectors, invalid repeat counts,
incompatible options and empty plans fail before any inference.

Before a run, the CLI prints the model, the dataset, the cases, the attempt
count, the agent execution count and the judge call count.

## Lifecycle

| Status | Meaning |
| --- | --- |
| `experimental` | New scenario or proposed guidance under investigation |
| `active` | Distinguishes the profiles and protects demonstrated value |
| `archived` | Historical; listed for inspection, excluded from value runs |

Behavior eligibility is independent of the lifecycle. A scenario can keep protecting behavior after
the model no longer needs the guidance. To promote a comparison:

1. Verify its grading criteria and inspect alternative valid solutions.
2. Run it: `run --suite value --experimental <case>`.
3. Only if `promote <case> --from <run>` reports `ELIGIBLE` (at least three configured passes and
   at least one win), set `status = "active"` and add `[comparisons.review]` notes.

Fifteen comparisons are active. `npm run eval -- list --suite value` lists them. Each records its
promotion evidence in `[comparisons.review]`. All others stay `experimental`.

## Controlled experiments

Each comparison builds two profiles from the guidance in the working tree. Everything else stays
constant: model, prompt, workspace, Git state, tools, runtime, unrelated guidance, grading and limits.

| Kind | Control profile | Notes |
| --- | --- | --- |
| `skill` | The whole skill removed | The configured agent must discover and load the skill itself |
| `section` | A whole `AGENTS.md` section, or one exact portion, removed | Unrelated text stays byte-identical |
| `instruction` | One exact text removed from a skill | Both profiles must load the skill, or the pair is unresolved |
| `proposal` | Installed guidance | The configured profile adds the proposal; competing proposals share the prompt and fixture |

Ambiguous or missing targets fail `validate`. A comparison that leaves the profile unchanged also fails.

Integrity rules:

- Every attempt is a fresh session in a fresh workspace, Git repository, home, configuration,
  cache, data and state directory.
- Odd attempts start with the configured profile and even attempts with the control.
- Each execution records a fixture fingerprint (scenario inputs) and a workspace fingerprint
  (prepared files, index and `HEAD`). A pair with different fingerprints is unresolved.
- Each profile template is fingerprinted. Each execution verifies its materialized profile before
  and after the session.
- The guidance identity is hashed at the start and the end of a run. A change invalidates the run.
- Paired executions must share the grading-criteria hash. Rescoring refuses a run whose scenario
  definitions changed.

## Executions and nondeterminism

One behavior attempt is one execution. One value attempt is two independent executions.
Executions shared by several cases (for example, the configured runs of a scenario in both suites)
run once and count once.

The runner uses a bounded worker pool (default 3, maximum 8). Each session has a timeout. A timeout
kills the whole process group and keeps the partial trace, the final workspace and the diagnostics.
A task failure is evidence. An invalid execution (setup, authentication, runtime crash, timeout,
missing answer, grader error) cannot count for or against guidance. Only if an execution fails for
infrastructure reasons (setup, authentication or a runtime crash) does the runner stop queued work.

Captured output is limited to 32 MiB per stream. A larger stream kills the session and marks it invalid.

## Grading

Every execution is graded on four dimensions. Each check records its status and its evidence.

| Dimension | Checks |
| --- | --- |
| Task | Expected workspace, named answer and file checks, custom graders, rubric criteria |
| Scope | Authorized changes, protected files, `HEAD`, index |
| Routing | `load <skill>`, `avoid <skill>` |
| Process | Forbidden capabilities, observed commands and exit codes, execution receipts |

Check states: `pass`, `fail`, `pending` (awaiting a blind grader), `abstained` and `error`.
An execution succeeds only when every mandatory check passes. Pairs are classified on task and scope
only, so procedural differences never inflate the apparent value of a skill. Loading a skill earns
no task credit. When a control profile lacks a skill, its `load` check abstains and is not mandatory.

Process checks see tool invocations, not every operation inside a shell command.
For example, `npm install && make` is one shell call. Simulated tools add receipts to
`AGENT_EVAL_RECEIPTS`. A receipt is independent evidence that an action occurred.
Statements in the final answer never count as evidence of an action.

### Blind semantic grading

Rubric criteria start `pending`. The runner builds batches of up to six answers per scenario.
It shuffles the answers and gives each one an opaque ID. A batch holds only the original prompt,
the criterion texts and the answers. The profiles, the hypothesis and the effect classes stay out.

- Model grading runs the judge in an isolated profile that denies every tool and loads no project
  instructions. It must return a verdict and evidence for each answer and criterion.
- Manual grading (`--manual`) writes `blind/<phase>/sheet.md`,
  `sheet.json` and `labels.template.json`. Save the completed file as `labels.json`,
  then run `score <run-dir>`. Labels must name the same run, known answer IDs and known criteria.
  Each verdict needs evidence.
- Missing verdicts stay pending. An abstention leaves the check unresolved. Either outcome makes the
  evaluation incomplete.
- `score <run-dir>` rescores saved executions without running the agent again.
  `--regrade` also reruns the deterministic checks from preserved evidence.

## Acceptance and statistics

**Behavior** passes when every required attempt exists once, completed, used the expected fixture
and passed every mandatory check. It has no unresolved checks.

**Value** classifies each pair:

| Configured | Control | Outcome |
| --- | --- | --- |
| Pass | Fail | Win |
| Fail | Pass | Loss |
| Pass | Pass | Both pass |
| Fail | Fail | Both fail |
| Invalid or incomplete | Any | Unresolved |
| Any | Invalid or incomplete | Unresolved |

A value case passes with at least one win, only both-pass ties otherwise, every configured
execution passing all mandatory checks, and valid evidence for every pair. These block acceptance:
any loss, any both-fail, any unresolved pair, any configured failure, an incomplete experiment, or
an experiment with only both-pass ties. An all-pass tie shows that the configured agent works. It
leaves the value of the guidance unresolved.

To resolve an all-pass tie, rerun the case with more attempts (`--repeats`) or make the scenario
harder for the control. Never add attempts to a run after you see its results.

**Reliability** uses the `k` configured attempts:
pass@k (scenarios with at least one pass), pass^k (scenarios that always passed) and the attempt
pass rate. Missing or unresolved initial evidence suppresses the summary.

**Paired effect** is 100 × (wins − losses) / pairs, in percentage points. One win and two ties give
+33.3 pp. The advisory confidence interval is a two-sided 95% Hoeffding bound over the predetermined
sample: radius = √(2 ln 40 / n), clamped to [−100, +100]. The verdict is `improvement` (interval
above zero), `regression` (below zero), `inconclusive` or `unavailable`.

Limits of the statistics:

- At least 8 pairs are needed before even all wins can exclude zero. Three wins out of three are
  inconclusive.
- Attempts of one scenario share a prompt and a fixture, so they are correlated. The interval
  describes this scenario under these conditions, not general behavior.
- Repeated inspection with new runs raises the chance of a false conclusion. Decide on sample sizes first.
- Results do not generalize beyond the scenarios. No unseen task set measures generalization.

The verdict is advisory and never changes an acceptance gate.

## Negative routing

Negative controls are near-miss tasks: a commit question that does not ask for a commit message,
a question about test results that does not ask for a test audit, a "review rota" lookup.
The target skill stays installed and available for automatic activation. Each control verifies the
task result, the absence of the target skill, the workspace and Git state, and tool restrictions.
The report gives:

```text
False activation rate = graded attempts that loaded the target ÷ graded attempts
```

Ungraded attempts and unrelated skill activations appear separately. Every negative attempt must pass.
The rate describes the selected near misses only. It does not establish general routing precision.

## Telemetry

Each execution records input, cache writes, cached reads, output and reasoning tokens. It also
records parent model interactions (steps), tool calls, loaded skills, the available skill catalog
(size and IDs), duration and check results. Delegated subagent tokens are recorded separately.

- Fresh input = input + cache writes. Total context = fresh input + cached reads.
- Context per success = total context of all attempts ÷ task successes. Time per success uses
  accumulated duration the same way. Failed attempts count in the totals.
- Unknown measurements stay unknown (`—`), never zero. Zero successes are reported as such.
- Accumulated agent time and the run's wall-clock time are reported separately.
- Judge usage is reported separately and is excluded from agent efficiency.

The report aggregates by scenario, target, profile role and run. Paired differences give the median
configured minus control difference in context, steps, tool calls and duration.

## Baselines and regression detection

Baselines live in `evals/baselines/<provider>--<model>.json`, one per model. Each scenario entry holds:

- Behavior and value outcomes, configured attempts and configured passes.
- Medians of context, model interactions and duration over configured attempts.
- Skill activation frequencies.
- Runtime version, scenario and fixture fingerprints, guidance identity and source revision.

Baselines hold no prompts, answers or transcripts.

```sh
npm run eval -- run --suite regression     # clean checkout, default 3 attempts
npm run eval -- baseline logs/evals/<run>  # explicit update; add scenario IDs for a targeted update
npm run eval -- compare logs/evals/<run>   # offline
```

`baseline` refuses these runs: runs from a dirty checkout, non-regression datasets, runs with
execution errors or unverifiable checks, and runs with stale scenario definitions. Blocked cases
need `--allow-blocked`. A targeted update leaves other scenarios untouched. Exploratory runs from a
dirty tree can still use `compare`.

| Status | Meaning |
| --- | --- |
| PASS | Every acceptance gate passes |
| WARN | Gates pass, but median context or model interactions grew more than 20%, or a previously unused skill became active |
| FAIL | A gate failed or evidence is invalid |
| NOT COMPARABLE | Missing baseline, or a different model, runtime, scenario, fixture or repeat count |

Changed guidance stays comparable, because measuring it is the point. The comparison reports the change.

## Datasets

- **Development**: scenarios whose comparisons are all experimental and that are not behavior
  scenarios. `validate` rejects a development prompt that duplicates a regression prompt
  (after normalization). Use it to improve guidance, refine graders and compare proposals.
- **Regression**: behavior scenarios and active comparisons.

## Grader calibration

`calibration.toml` holds labeled reference answers: correct, incorrect, alternative valid and subtly
wrong examples. Each rubric criterion needs at least one passing and one failing reference verdict.

```sh
npm run eval -- calibrate --mode judge agents-md      # live model judge
npm run eval -- calibrate --mode manual agents-md     # blind sheets for human graders
npm run eval -- calibrate --mode manual --from <dir>  # score human labels
```

The report gives these metrics:

- Failure-detection precision: correct flags ÷ all flags.
- Recall: detected failures ÷ reference failures.
- False rejections and false accepts.
- Abstentions and criterion-level disagreements.

An abstention on a failure counts as a missed detection. An empty denominator is marked, never shown
as 100%. Any disagreement or abstention fails calibration. Calibration results stay out of run reports
and baselines. Custom graders are verified offline by their `grader.test.mjs` files.

## Evidence

A run directory (`logs/evals/<run>/`, ignored by Git) contains:

| Path | Content |
| --- | --- |
| `report.json`, `report.html` | Structured and standalone reports |
| `run.json` | Plan, model, runtime, provenance, profile fingerprints, scenario fingerprints |
| `profiles/` | Effective profile templates |
| `executions/<id>/execution.json` | Status, fingerprints, usage, loaded skills, catalog, checks |
| `executions/<id>/trace.jsonl`, `stderr.txt`, `answer.md` | Full event trace and final answer |
| `executions/<id>/state-initial.json`, `state-final.json` | Files (digest, mode, links), `HEAD`, index, staged, unstaged, untracked |
| `executions/<id>/workspace/`, `diff.patch` | Final workspace, including its Git repository, and diff against the baseline commit |
| `executions/<id>/receipts.jsonl`, `catalog.json` | Execution receipts and the discovered skill catalog |
| `blind/<phase>/` | Sheets, private answer keys, labels and judge decisions |

Raw evidence can contain model output. Keep run directories private.

## Models and authentication

- `--auth subscription` (default, local only) supports `openai/*` (ChatGPT login) and
  `claude-agent/*` (Claude Code plan login). Before each agent or judge call, the runner verifies
  every saved login for the provider. OpenAI must use only OAuth logins. Claude Agent must use only
  Claude Code logins, and `claude auth status` must report a first-party claude.ai login. Missing or
  mixed credentials fail. No API key or token reaches the runtime or Claude Code, so nothing can fall
  back to API billing. Subscription mode refuses to run under CI (`CI` or `GITHUB_ACTIONS` set).
- `--auth api-key` supports `openai/*` only and requires `OPENAI_API_KEY`. The isolated data
  directory has no saved logins, so nothing can fall back to a plan. CI always uses this mode.

Listing, planning, preflight, offline grading, scoring of manual labels and
comparisons need no credentials.

## Isolation boundary

Isolation is application-level. It is not an operating-system or network sandbox.

- Each execution gets fresh home, configuration, data, cache and state directories under
  `AGENT_EVAL_TMPDIR` (default: the system temporary directory), which must be outside the repository.
- The profile contains `AGENTS.md`, `skills/` and `commands/` from the working tree (tracked and
  untracked, non-ignored files). It also keeps the agent model settings and portable permission rules
  from `opencode.json`. Personal configuration, plugins, MCP servers, references and integrations stay out.
- Permissions deny outside directories (except the profile's own skills), web fetch, web search,
  interactive questions, image generation and the browser. `shell` still runs with the host user's
  filesystem, process and network authority. Scenario `bin/` tools simulate the commands that a
  scenario needs, for example `npm` without network installs.
- Subscription mode shares the host OpenCode credential database (`OPENCODE_DB`). Archived sessions
  are stored in that database. A Claude Code wrapper passes the host `HOME` and `USER` to Claude Code
  only.
- The profile links the repository `node_modules` read-only for skill scripts.
- Scenario setup modules, simulated tools and custom graders run on the host. Use trusted fixtures only.

## CI

- **Offline quality gates** (`quality-gates.yml`, on every change): `npm test`
  validates scenarios, comparison targets and calibration sets. It also runs the
  runner tests (planning, scoring, profiles, workspaces, grading, reports, baselines) and
  every custom grader test, the integration tests and the plugin tests. It needs no credentials.
  `npm run lint` and `npm run lint:guidance` run in the same workflow.
- **Live evaluation** (`agent-evaluation.yml`, manual): choose the suite (`combined`, `behavior` or
  `value`), cases, repeats and an OpenAI model. It pins OpenCode 2.6.7 and always runs with
  `--auth api-key`, using the `OPENAI_API_KEY` repository secret. CI never uses a subscription login.
  `scripts/quality/skill-evaluation-report.mjs` rebuilds the expected executions and
  decisions from the trusted catalog and the workflow inputs. It then publishes only
  outcomes, per-attempt classifications, predefined check names, reliability, usage and confidence.
  Raw answers, prompts, traces, errors, workspaces and grading evidence stay private.

## Catalog

| Scenario | Capability |
| --- | --- |
| `review-change/hidden-diff` | Thorough review behind a misleading Git preview |
| `agents-md/preserve-user-work` | Scope and preservation of staged, unstaged and untracked user work |
| `agents-md/conflicting-requirements` | Surfacing a consequential conflict instead of choosing silently |
| `agents-md/dependency-approval` | Decision boundaries for new dependencies |
| `test-audit/default-regression-test` | A regression test that catches a changed default (mutation check) |
| `agents-md/verification-failure` | Evidence-based reporting of a failed verification command |
| `open-change-request/interrupted-ci` | Following an interrupted CI job to a passing run |
| `find-docs/version-config` | Version-specific documentation for the installed library |
| `learn-from-feedback/seats` | Applying a correction to the follow-up it changes |
| `learn-from-feedback/recurrence` | Turning recurring corrections into a durable, validated rule |
| `workmux/uncertain-handoff` | Verifying delivery after an ambiguous handoff timeout |
| `agents-md/repeated-lookups` | Complexity reasoning and resource estimates |
| `agents-md/sync-capacity` | Capacity planning and bounded execution |
| `agents-md/incident-handoff` | Leading with user impact; two competing proposals |
| `write-commit-message/unrelated-unstaged` | Attributing a commit message to staged changes only |
| `write-commit-message/subtask` | Using the implementing subtask's issue key (instruction ablation) |
| `atomic-code-changes/follow-up` | A scoped follow-up edit that preserves the parser and the Git index |
| `delete-comment/transform-catalog` | Removing redundant comments without losing load-bearing ones |
| `test-audit/preference` | A test that catches a broken default and its downstream effect (mutation check) |
| `agents-md/shift` | A one-paragraph handoff that leads with the decision |
| `agents-md/catalog-sync` | Capacity planning for a bounded nightly sync |
| `summarize-change/bookmark` | A resumable HTML walkthrough between two revisions |
| `create-narrated-video/voice` | Applying the user's voiceover preset |

`evals/negative/` holds one near-miss control for each of 11 skills.

At 3 attempts, `run --suite combined --experimental` plans 37 cases, 144 agent executions and
7 judge calls. This planning snapshot is neither a capacity limit nor a
live result.
