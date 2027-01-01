// Monthly ledger report used by the finance dashboard.
export const columns = ['date', 'payee', 'memo', 'amount'];

export function rows(entries) {
  return entries.map(entry => columns.map(column => entry[column] ?? ''));
}

export function toTable(entries) {
  return [columns, ...rows(entries)].map(row => row.join('\t')).join('\n');
}
