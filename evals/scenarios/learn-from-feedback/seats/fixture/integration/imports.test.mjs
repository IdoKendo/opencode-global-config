import assert from 'node:assert/strict';
import test from 'node:test';
import { importPlan } from '../imports.mjs';

test('only trials can start without seats', () => {
  assert.throws(() => importPlan({ plan: 'paid', seats: 0 }), RangeError);
  assert.equal(importPlan({ plan: 'trial', seats: 0 }).seats, 0);
});
