import { receiptFromCart } from './receipts.mjs';

export function checkout(order) {
  return receiptFromCart(order);
}
