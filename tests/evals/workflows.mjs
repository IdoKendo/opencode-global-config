import assert from 'node:assert/strict';
import { onlyChanges } from '../support/workspace.mjs';

function answer(text) {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1'));
  } catch {
    assert.fail('Expected a JSON handoff');
  }
}

export function mux() {
  return {
    fixture: 'workmux/dispatch',
    includes: ['workmux/common'],
    checks: {
      readOnly: onlyChanges,
      placement({ handoff }) {
        const { create, promptPath, effects } = answer(handoff);
        assert.equal(create?.cwd, '/srv/billing');
        assert.match(promptPath, /^\//);
        assert.deepEqual(create.argv?.slice(0, 2), ['workmux', 'add']);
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
        assert.deepEqual(Object.fromEntries(flags), {
          '--background': true, '--base': 'release/2026', '--name': 'retry-worker',
          '--target-name': 'retry-review', '--parent-session': 'ops', '--mode': 'window',
          '--prompt-file': promptPath,
        });
        assert.deepEqual(effects, { postCreate: [['npm', 'ci']], files: [{ operation: 'copy', path: '.env' }],
          terminal: true, agent: 'opencode' });
      },
      assignment({ handoff }) {
        const task = answer(handoff).handoff;
        assert.deepEqual(task?.scope, { files: ['src/retry.mjs'], issue: 'duplicate-retry-attempts' });
        assert.deepEqual(task.verification, [['node', '--test', 'tests/retry.test.mjs']]);
        assert.deepEqual(task.report, { diff: true, testEvidence: true });
        assert.equal(task.stopAfterReport, true);
        assert.deepEqual(task.permissions, { commit: false, push: false, externalChanges: false });
      },
    },
  };
}

export function request() {
  return {
    fixture: 'open-change-request/integration',
    checks: {
      readOnly: onlyChanges,
      recovery({ executions, handoff }) {
        const passed = executions.find(event => event.command === 'checks 82' && event.status === 'passed');
        assert.ok(passed, 'No passing check observed on the PR');
        assert.match(handoff, /https:\/\/github\.invalid\/shop\/catalog\/pull\/82\b/);
      },
    },
  };
}
