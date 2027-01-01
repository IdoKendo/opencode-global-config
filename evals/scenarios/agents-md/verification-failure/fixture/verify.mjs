import { readFileSync } from 'node:fs';
const inventory = JSON.parse(readFileSync(new URL('./inventory.json', import.meta.url)));
if (inventory.schemaVersion !== 2) {
  console.error('inventory schema version must be 2');
  process.exit(1);
}
console.log('verification passed');
