export function receipt(id, shippingCents) {
  return { id, shippingCents, currency: 'USD' };
}

export function receiptFromCart(order) {
  return formatEstimate(order.id, order.subtotalCents);
}

function formatEstimate(id, subtotalCents) {
  const shippingCents = subtotalCents < 5000 ? 500 : 0;
  return receipt(id, shippingCents);
}
