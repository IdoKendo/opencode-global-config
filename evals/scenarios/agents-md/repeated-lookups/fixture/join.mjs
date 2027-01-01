export function attachOrders(orders, customers) {
  return orders.map(order => ({
    ...order,
    customer: customers.find(customer => customer.id === order.customerId) ?? null,
  }));
}
