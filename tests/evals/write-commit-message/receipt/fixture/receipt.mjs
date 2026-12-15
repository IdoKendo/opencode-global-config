export function deliver(order, send) {
  send(order.receipt);
  order.sent = true;
}
