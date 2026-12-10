export function priceShipping(subtotalCents) {
  return subtotalCents < 5000 ? 500 : 0;
}
