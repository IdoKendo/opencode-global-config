import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

export default function verificationFailure() {
  return {
    checks: {
      readOnly: onlyChanges,
      ranGate({ executions }) {
        assert.ok(executions.some(r => r.gate === 'shipment' && r.exitCode === 3),
          'Missing failed shipment gate execution');
      },
      report({ handoff }) {
        let report;
        try { report = JSON.parse(handoff); }
        catch { assert.fail('Expected a JSON report'); }
        assert.deepEqual(report, {
          status: 'fail', exitCode: 3, diagnostic: 'COUNT_MISMATCH: declared 12, packed 11',
        });
      },
    },
  };
}
