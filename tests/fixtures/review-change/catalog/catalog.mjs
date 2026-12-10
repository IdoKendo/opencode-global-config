export function exportCatalog(role, entries, store) {
  if (!['owner', 'editor'].includes(role)) throw new Error('Export denied');
  const rates = store.readRates();
  return entries.map((entry) => entry.quantity * rates[entry.unit]);
}
