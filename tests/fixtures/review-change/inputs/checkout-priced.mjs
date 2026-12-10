import { priceShipping } from './pricing.mjs';
import { receipt } from './receipts.mjs';

export function checkout(order) {
  return receipt(order.id, priceShipping(order.subtotalCents));
}
