import assert from 'node:assert/strict';
import test from 'node:test';
import { spool } from '../evals/reference.mjs';

test('a valid latest-version snippet cannot substitute for the pinned collector or its evidence', () => {
  const { source, config } = spool().checks;
  source({ executions: [{ page: '/parcelquill/collector/v2.4/spooling' }] });
  assert.throws(() => source({ executions: [{ page: '/parcelquill/collector/v3.0/spooling' }] }));
  config({ handoff: 'Use:\n```json\n{"journal":{"limitKiB":2048,"medium":"volume"}}\n```' });
  assert.throws(() => config({ handoff: '{"spool":{"backend":"disk","capacityBytes":2097152}}' }));
  assert.throws(() => config({ handoff: '{"journal":{"medium":"volume","limitKiB":2097152}}' }));
});
