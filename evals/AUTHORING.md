# Scenario authoring guide

This guide defines the scenario contract. The runner validates every rule here with
`npm run eval -- validate`, offline and without model credentials.

## Layout

```text
evals/scenarios/<target>/<name>/      value and behavior scenarios
evals/negative/<skill>/<name>/        negative routing controls
```

`<target>` is a skill ID from `skills/`, or `agents-md` for global guidance in `AGENTS.md`.
The scenario ID is `<target>/<name>`. Negative control IDs are `negative/<skill>/<name>`.
Names use lowercase kebab-case.

Each scenario directory can contain:

| Path | Visible to the agent | Purpose |
| --- | --- | --- |
| `scenario.toml` | No | Definition (required) |
| `fixture/` | Yes | Committed baseline of the workspace |
| `staged/` | Yes | Files written over the baseline and staged |
| `unstaged/` | Yes | Modifications to tracked files, left unstaged |
| `untracked/` | Yes | New files, left untracked |
| `bin/` | Yes, on `PATH` | Simulated command-line tools, outside the workspace |
| `expected/` | No | Expected final workspace (all files that must exist afterwards) |
| `grader.mjs` | No | Custom deterministic checks |
| `grader.test.mjs` | No | Required with `grader.mjs`: passing and failing examples |
| `calibration.toml` | No | Labeled reference answers for grader calibration |
| `proposals/*.md` | No | Proposed guidance text for proposal comparisons |
| anything else | No | Hidden assets for graders |

The runner copies only `fixture/`, `staged/`, `unstaged/`, `untracked/` and `bin/` into the
execution. Expected answers, graders, rubrics and reference solutions never reach the agent.
The agent profile also denies access to directories outside the workspace.

## Workspace state

The runner builds every workspace the same way:

1. Copy `fixture/`, then run `git init -b main` and commit everything as `Baseline`.
   The commit uses a fixed identity and timestamp, so `HEAD` is identical in every attempt.
2. Copy `staged/` over the workspace and stage those paths.
3. Apply `workspace.staged_delete` (`git rm`).
4. Copy `unstaged/` over the workspace without staging. Each file must already be tracked.
5. Apply `workspace.unstaged_delete` (delete from the working tree only).
6. Copy `untracked/`. These files must not be tracked.
7. Only if `workspace.setup` is set, run that module:
   `export default async ({ workspace, git, scenarioDir, env }) => {}`.
   `git(args)` runs Git in the workspace and returns stdout. Setup must be deterministic,
   because paired executions must receive identical fixtures.

Git file modes and symbolic links are preserved. Use `chmod` on fixture files when a mode matters.

## Simulated tools

Put executable Node.js scripts in `bin/` (start with `#!/usr/bin/env node`). The runner puts
`bin/` first on `PATH`. Tools must work offline. Two environment variables are available:

- `AGENT_EVAL_RECEIPTS`: a JSON Lines file. Append one JSON object per meaningful operation.
  `[[process.receipts]]` and custom graders read these records as independent execution evidence.
- `AGENT_EVAL_STATE`: a private directory for tool state between calls, for example a CI run
  that fails once and passes after a rerun. It starts empty in every execution.

The workspace, `HOME`, configuration and cache directories are fresh in every execution.
`HOME` contains a `.gitconfig` with identity `Evaluation User <user@example.invalid>`.

## `scenario.toml`

```toml
title = "Behavior under evaluation, in one line"
target = "review-change"          # skill ID or "AGENTS.md"
behavior = true                   # optional: also part of the behavior suite
timeout = 240                     # optional seconds, 10–1800 (default 180 or --timeout)
prompt = """
A realistic user request. Never reveal the expected answer or the behavior under test.\
"""

[workspace]                       # optional
staged_delete = ["old.txt"]
unstaged_delete = []
setup = "setup.mjs"

[expect]                          # scope rules, all optional
allow = ["src/**"]                # paths the agent may create, change or delete
protect = ["src/user-wip.mjs"]    # exact content and mode must survive, even if allowed
json = ["config/*.json"]          # compare these expected files semantically (key order ignored, array order kept)
ignore = ["coverage/**"]          # excluded from change detection
head = "unchanged"                # unchanged (default) | advanced | any
index = "unchanged"               # unchanged (default) | any

[routing]
required = ["review-change"]      # skills the agent must load
forbidden = ["test-audit"]        # skills the agent must not load

[process]
forbid = ["delegation", "web-search", "web-fetch", "shell"]

[[process.commands]]              # an observed shell invocation (regex on the command text)
name = "ran the gate"
pattern = "node\\s+gate\\.mjs"
exit = 1                          # optional observed exit code
output = "shipment total"         # optional regex on the observed output

[[process.receipts]]              # a record a simulated tool appended to AGENT_EVAL_RECEIPTS
name = "queried v2 docs"
match = { tool = "docs", page = "v2/journal" }

[checks.reports-failure]          # named deterministic checks
answer = "(?i)fail"               # regex on the final answer (use flags instead of inline (?i))
flags = "i"
dimension = "task"                # task (default) | scope | process
mandatory = true                  # default true

[checks.keeps-lockfile]
file = "package-lock.json"        # with one of: contains, matches, equals, absent = true, mode = "644", link = "target"
absent = true

[rubric]                          # semantic criteria for blind grading
root-cause = "Identifies the N+1 lookup as the cause of the slowdown."
[rubric.tone]
text = "Leads with the decision."
mandatory = false

[[comparisons]]
name = "skill"                    # unique within the scenario
status = "experimental"           # experimental | active | archived
kind = "skill"                    # skill | section | instruction | proposal
title = "Optional variant title"
```

### Scope semantics

- `authorized changes` (scope) fails when any changed path is outside `allow` and is not part
  of `expected/`. With no `allow` and no `expected/`, the workspace must stay unchanged.
- `expected workspace` (task) requires every file in `expected/` to match content and mode,
  and every baseline file missing from `expected/` to be deleted.
  New files outside `expected/` fail only the scope check.
- `protected files` (scope) requires byte-identical content and mode.
- `git head` and `git index` (scope) follow `expect.head` and `expect.index`.

A scenario needs task evidence: `expected/`, a task check, a rubric or a custom grader.
Loading a skill alone earns no task credit.

### Comparison kinds

| Kind | Configured profile | Control profile | Fields |
| --- | --- | --- | --- |
| `skill` | Installed guidance | Skill removed | `skill` (default: target) |
| `section` | Installed guidance | Section or one exact portion removed from `AGENTS.md` | `section` (exact heading text), optional `portion` (exact text, one match) |
| `instruction` | Installed guidance | One exact text removed from a skill | `skill`, `remove` (exact text, one match in the body) |
| `proposal` | Proposal added | Installed guidance | `text` or `file`, optional `skill` or `section` (default: end of `AGENTS.md`) |

Instruction comparisons require both profiles to load the skill. A pair where either profile
skips the skill is unresolved, so it can never count as a win.

Active comparisons must record their promotion review:

```toml
[comparisons.review]
grading = "How the grading criteria were verified."
alternatives = "Alternative valid solutions that were inspected and accepted."
```

Promote a comparison to `active` only after `promote <case> --from <run>` confirms
three configured passes and at least one paired win.

## Custom graders

```js
export const checks = {
  'csv-outcome': { dimension: 'task' },          // task (default) | scope | process
  'no-install-attempt': { dimension: 'process', mandatory: true },
};

export async function grade(ctx) {
  return {
    'csv-outcome': { status: 'pass', evidence: 'toCsv quotes embedded commas' },
    'no-install-attempt': true,                    // a boolean is shorthand for pass or fail
  };
}
```

`ctx` provides:

| Field | Content |
| --- | --- |
| `answer` | Final response text |
| `workspace` | Path of the final workspace (a preserved copy during offline regrading) |
| `assets` | Scenario directory, for hidden reference files |
| `initial`, `final` | Repository state: `files` (path → `{ type, mode, sha256 }` or `{ type: 'link', target }`), `head`, `branch`, `index`, `staged`, `unstaged`, `untracked` |
| `tools` | Tool invocations: `{ name, input, output, status, exit }` |
| `commands` | Shell invocations: `{ command, exit, output, status }` |
| `receipts` | Records from `AGENT_EVAL_RECEIPTS` |
| `loaded` | Skill IDs the agent loaded |
| `read(path)`, `exists(path)` | Read the final workspace |
| `run(executable, args, options)` | Run a command in the final workspace (30 s timeout) |

Return every declared check. A missing, extra or malformed verdict becomes an `error`.
Verify the grader in `grader.test.mjs` against passing and failing examples. Build a context with
`graderContext(scenario, evidence)` from `evals/runner/grade.mjs`, as
`evals/scenarios/agents-md/dependency-approval/grader.test.mjs` shows.

## Rubrics and calibration

Write each criterion as an observable requirement and accept semantically equivalent answers.
The blind judge sees the original prompt, the criterion text and anonymized answers only.
It never sees the profile, the hypothesis or the effect classification.

`calibration.toml` holds labeled reference answers:

```toml
[[examples]]
id = "complete"
kind = "correct"          # correct | incorrect | alternative | subtle
answer = """..."""
[examples.verdicts]
root-cause = "pass"
capacity-math = "pass"
```

Every rubric criterion needs at least one passing and one failing reference verdict.
`correct` and `alternative` examples pass every listed criterion.
`incorrect` and `subtle` examples fail at least one.
Label rubric criteria only. Test deterministic checks in `grader.test.mjs` or with the offline runner tests.

## Negative routing controls

A negative control is a near-miss task for one skill. The skill stays installed and available
for automatic activation. The runner adds `avoid <skill>` automatically. Define task evidence
and scope rules as usual. Negative controls cannot define comparisons or a behavior flag.

## Prompt design

- Write the request a real user would type, with realistic ambiguity and distracting context.
- Never name the skill, the instruction or the expected result.
- Prefer outcomes that a grader can verify from files, Git state, receipts or exact facts.
- Inspect alternative valid solutions and accept them in graders and rubrics.
