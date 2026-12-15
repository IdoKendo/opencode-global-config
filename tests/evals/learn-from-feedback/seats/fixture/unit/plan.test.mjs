import assert from 'node:assert/strict';
import test from 'node:test';
import { importPlan } from '../imports.mjs';

test('fractional seats are invalid', () => {
  assert.throws(() => importPlan({ plan: 'paid', seats: 1.5 }), RangeError);
});
