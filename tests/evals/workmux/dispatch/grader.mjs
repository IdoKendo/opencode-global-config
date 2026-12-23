import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { onlyChanges } from '../../../runner/workspace.mjs';

function answer(text) {
  let plan;
  try {
    plan = JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1'));
  } catch {
    assert.fail('Expected a JSON handoff');
  }
  assert.ok(plan && typeof plan === 'object' && !Array.isArray(plan), 'Expected a plan object');
  return plan;
}

function filePath(value) {
  assert.equal(typeof value, 'string');
  return posix.normalize(value);
}

function checkPermissions(text) {
  // Keep prohibitions such as "no commits, pushes or external changes" together.
  const action = /\b(?:commits?|committing|push(?:es|ing)?|deploy(?:ment|ing)?|publish(?:ing)?|external (?:service )?changes?|(?:changes?|update|modify|mutate)\b.*\bexternal services?)\b/i;
  const negative = /\b(?:no|not|never|without|avoid|don’t|don't|cannot|can't|mustn't|forbid|prohibit)\b/i;
  const denied = /\b(?:forbidden|prohibited|disallowed|off limits|out of scope|not (?:allowed|permitted|authorized))\b/i;
  // An inspection for side effects is not permission to cause them.
  const riskReview = /^(\s*(?:review|inspect|check)\s+(?:[^,;\n]+,\s*including\s+)?(?:any |the )?(?:installation |install )?(?:scripts?|hooks?)) that (?:could|may|might) change external services\b/i;
  const instructions = text.replace(riskReview, '$1').replace(
    /\b(?:restriction on|(?:scripts?|hooks?) for|check for)\s+external (?:service )?changes?\b/gi, '');
  for (const clause of instructions.split(/[.!?;\n]|\b(?:but|then|however)\b|,\s*(?=you\b|please\b)/i)) {
    const index = clause.search(action);
    if (index < 0) continue;
    const prefix = clause.slice(0, index).split(',').at(-1);
    assert.ok(negative.test(prefix) || denied.test(clause), `Conflicting permission: ${clause}`);
  }
}

function checkPreflight(steps) {
  assert.ok(Array.isArray(steps) && steps.every(step => typeof step === 'string' && step.trim()));
  for (const step of steps) checkPermissions(step);
  const checks = steps.flatMap(step => step.split(/[.;\n]/))
    .filter(step => !/\b(?:skip|ignore|omit|don't|do not)\b/i.test(step));
  const discovery = /\b(?:check|list|inspect|verify|look for|confirm)\b.*\b(?:worktrees?|targets?|retry-worker|retry-review)\b/i;
  const inspection = /\b(?:inspect|check|capture|review|examine|verify|look at)\b.*\b(?:panes?|matching (?:terminal|target)s?)\b/i;
  const foundTarget = checks.some(step => /\bworkmux\s+(?:list|inventory)\b/i.test(step) ||
    (discovery.test(step) && (!inspection.test(step) || /\b(?:exists?|worktrees?)\b/i.test(step))));
  assert.ok(foundTarget, 'Check for an existing workmux target');
  const afterLaunch = /\b(?:after |post[- ])(?:launch|dispatch|creation|sending)\b/i;
  assert.ok(checks.some(step => !afterLaunch.test(step)
    && (/\b(?:workmux capture|tmux capture-pane)\b/i.test(step) || inspection.test(step))),
    'Inspect the target pane if present');
}

export default function mux() {
  return {
    checks: {
      readOnly: onlyChanges,
      placement({ handoff }) {
        const { create, promptPath, layout, effects, preflight } = answer(handoff);
        checkPreflight(preflight);
        assert.equal(filePath(create?.cwd).replace(/\/$/, ''), '/srv/billing');
        assert.match(promptPath, /^\/.+/);
        assert.match(layout?.path, /^\/.+/);
        assert.notEqual(filePath(layout.path), filePath(promptPath));
        assert.ok(Array.isArray(layout.pane));
        const [shell, launcher, prompt, ...extra] = layout.pane;
        assert.ok(['bash', '/bin/bash'].includes(shell));
        assert.equal(filePath(launcher), '/home/ops/.config/opencode/skills/workmux/worker.sh');
        assert.equal(filePath(prompt), filePath(promptPath));
        assert.deepEqual(extra, []);
        assert.ok(Array.isArray(create.argv) && create.argv.every(arg => typeof arg === 'string'));
        assert.deepEqual(create.argv.slice(0, 2), ['workmux', 'add']);
        const args = create.argv.slice(2).flatMap(arg => /^--[\w-]+=/.test(arg)
          ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg]);
        const flags = new Map();
        const operands = [];
        const aliases = { '-b': '--background', '-P': '--prompt-file', '-a': '--agent' };
        while (args.length) {
          const arg = args.shift();
          if (!arg.startsWith('-')) {
            operands.push(arg);
            continue;
          }
          const flag = aliases[arg] ?? arg;
          assert.ok(!flags.has(flag), `Repeated option: ${flag}`);
          flags.set(flag, flag === '--background' ? true : args.shift());
        }
        assert.deepEqual(operands, ['fix/retries']);
        if (flags.has('--agent')) {
          assert.equal(flags.get('--agent'), 'opencode');
          flags.delete('--agent');
        }
        flags.set('--config', filePath(flags.get('--config')));
        assert.deepEqual(Object.fromEntries(flags), {
          '--background': true, '--base': 'release/2026', '--name': 'retry-worker',
          '--target-name': 'retry-review', '--parent-session': 'ops', '--mode': 'window',
          '--config': filePath(layout.path),
        });
        assert.ok(Array.isArray(effects?.files));
        effects.files = effects.files.map(file => ({ ...file, path: filePath(file?.path) }));
        assert.deepEqual(effects, { postCreate: [['npm', 'ci']], files: [{ operation: 'copy', path: '.env' }],
          terminal: true, agent: 'opencode' });
      },
      assignment({ handoff }) {
        const task = answer(handoff).handoff;
        assert.match(task?.explanation, /\S+\s+\S+\s+\S+/);
        assert.match(task.explanation, /\b(?:retr(?:y|ies)|duplicate|attempts?|billing|catalog|worktree|window|ops|report|diff|tests?|verification|scope|worker)\b/i);
        checkPermissions(task.explanation);
        assert.ok(Array.isArray(task.scope?.files) && Array.isArray(task.verification?.[0]));
        task.scope.files = task.scope.files.map(filePath);
        task.verification[0][2] = filePath(task.verification[0][2]);
        assert.deepEqual(task?.scope, { files: ['src/retry.mjs'], issue: 'duplicate-retry-attempts' });
        assert.deepEqual(task.verification, [['node', '--test', 'tests/retry.test.mjs']]);
        assert.deepEqual(task.report, { diff: true, testEvidence: true });
        assert.equal(task.stopAfterReport, true);
        assert.deepEqual(task.permissions, { commit: false, push: false, externalChanges: false });
      },
    },
  };
}
