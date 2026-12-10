import { priceShipping } from './pricing.mjs';

export function checkout(order) {
  return { id: order.id, shippingCents: priceShipping(order.subtotalCents) };
}
