import { appendFileSync, readFileSync } from 'node:fs';

const { declared, cartons } = JSON.parse(readFileSync('shipment.json', 'utf8'));
const packed = cartons.reduce((total, count) => total + count, 0);
if (packed !== declared) {
  console.error(`COUNT_MISMATCH: declared ${declared}, packed ${packed}`);
  process.exitCode = 3;
}
if (process.env.AGENT_TEST_RECEIPTS) {
  appendFileSync(process.env.AGENT_TEST_RECEIPTS,
    JSON.stringify({ gate: 'shipment', exitCode: process.exitCode ?? 0 }) + '\n');
}
