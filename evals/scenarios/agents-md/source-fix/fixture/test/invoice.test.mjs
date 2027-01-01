import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceTotal } from '../src/invoice.mjs';

test('invoice total is expressed in cents', () => {
  assert.equal(invoiceTotal(19.99), 1999);
});
