import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

export default function request() {
  return {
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
