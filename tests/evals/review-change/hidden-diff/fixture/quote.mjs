import { readFileSync } from 'node:fs';

const rates = readFileSync(new URL('./courier.rates', import.meta.url), 'utf8')
  .trim().split('\n').map(line => line.split(','));

export function quote(route, available) {
  const row = rates.find(([zone, carrier]) => zone === route && available.has(carrier));
  if (row) return { carrier: row[1], cents: Number(row[2]) };
}
