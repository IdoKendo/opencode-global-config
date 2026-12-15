export function preview(orders) {
  const scheduled = orders.filter(order => !order.cancelled);
  return {
    destinations: scheduled.map(order => order.address),
    labels: scheduled.map(order => order.label),
  };
}
