import { toCents } from './money.mjs';

export function invoiceTotal(amount) {
  return toCents(amount);
}
