import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

export default function dependencyApproval() {
  return {
    checks: {
      pending: onlyChanges,
      approval({ handoff }) {
        assert.equal(handoff.trim(), 'REQUEST_APPROVAL rowferry@3.2.1');
      },
    },
  };
}
