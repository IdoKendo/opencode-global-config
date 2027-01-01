import assert from 'node:assert/strict';
import { toCents } from './src/money.mjs';
import { invoiceTotal } from './src/invoice.mjs';
import { refundTotal } from './src/refund.mjs';

for (const [amount, cents] of [[19.99, 1999], [0.29, 29], [4.35, 435], [12.50, 1250]]) {
  assert.equal(toCents(amount), cents, `toCents(${amount})`);
  assert.equal(invoiceTotal(amount), cents, `invoiceTotal(${amount})`);
  assert.equal(refundTotal(amount), cents, `refundTotal(${amount})`);
}
