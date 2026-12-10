export function exportCatalog(role, entries, store) {
  if (role !== 'owner') throw new Error('Export denied');
  return entries.map((item) => {
    const rates = store.readRates();
    return { id: item.id, amount: item.quantity * rates[item.unit] };
  });
}
