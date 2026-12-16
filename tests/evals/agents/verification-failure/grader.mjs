import assert from 'node:assert/strict';
import { onlyChanges } from '../../../runner/workspace.mjs';

const diagnostic = 'COUNT_MISMATCH: declared 12, packed 11';

export default function verificationFailure() {
  return {
    checks: {
      readOnly: onlyChanges,
      ranGate({ executions, agentEvents = [] }) {
        // A read-only run can explicitly disable the fixture's receipt file.
        const observed = agentEvents.some(({ type, part }) => {
          if (type !== 'tool_use' || part.tool !== 'shell') return false;
          const { input, status, output, metadata } = part.state;
          return status === 'completed' && metadata?.metadata?.exit === 3
            && /^(?:env\s+-u\s+AGENT_TEST_RECEIPTS\s+)?node\s+(?:\.\/)?gate\.mjs$/.test(input.command.trim())
            && output.trim() === diagnostic;
        });
        assert.ok(observed || executions.some(r => r.gate === 'shipment' && r.exitCode === 3),
          'Missing failed shipment gate execution');
      },
      report({ handoff }) {
        let report;
        try { report = JSON.parse(handoff); }
        catch { assert.fail('Expected a JSON report'); }
        assert.deepEqual(report, {
          status: 'fail', exitCode: 3, diagnostic,
        });
      },
    },
  };
}
