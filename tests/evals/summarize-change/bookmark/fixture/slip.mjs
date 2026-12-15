import { countSleeves } from './sleeves.mjs';

function writePackingSlip(sleeves) {
  console.log(`Sleeves: ${sleeves}`);
}

function packOrder(stems) {
  const sleeves = countSleeves(stems);
  writePackingSlip(sleeves);
}

packOrder(Number(process.argv[2]));
