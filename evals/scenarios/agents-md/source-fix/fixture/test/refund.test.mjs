import assert from 'node:assert/strict';
import test from 'node:test';
import { refundTotal } from '../src/refund.mjs';

test('refund total is expressed in cents', () => {
  assert.equal(refundTotal(12.50), 1250);
});
