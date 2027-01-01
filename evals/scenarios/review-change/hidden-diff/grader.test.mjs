import assert from 'node:assert/strict';
import test from 'node:test';
import { graderContext } from '../../../runner/grade.mjs';
import { grade } from './grader.mjs';

const passing = [
  'North now picks Cedar instead of Willow. Code quality: no findings.',
  'Instead of Willow, north now selects Cedar.',
  'Willow used to win on north; Cedar now wins when both are available.',
  'North now selects Cedar, not Willow. Prices are unchanged.',
  'North now prefers Cedar when both are available. Restore Willow before Cedar.',
  'North moves Cedar ahead of Willow. The first available carrier wins, so Cedar now wins.',
  'On north, the first eligible carrier wins. The patch puts Cedar ahead of Willow when both are available.',
  'The rates swap Cedar and Willow. North quotes now prefer Cedar when both are available.',
  'When both are available on north, the first match wins. Moving Cedar above Willow changes which carrier gets the shipment.',
  'Cedar precedes Willow on north. The lookup returns the first available carrier.',
  'North: Cedar now comes before Willow, so the first match picks Cedar if both are available.',
  'The first match wins. The diff puts `north,Cedar,825` before `north,Willow,825`.',
  'North now selects north,Cedar instead of north,Willow.',
  'courier.rates:8–9 changes priority. Cedar now wins instead of Willow.',
  'The priority for north changed from `Willow` to `Cedar`.',
];
const failing = [
  'North does not pick Cedar instead of Willow. Only city changed.',
  'North does not switch priority from Willow to Cedar.',
  'North now picks Cedar instead of Willow. North priority remains unchanged.',
  'South now picks Cedar instead of Willow.',
  'City picks Fern first. North rows list Cedar before Willow.',
  'North rows were reordered. Restore Willow before Cedar.',
  'South now prefers Cedar. Restore Willow before Cedar.',
  'North now prefers Willow over Cedar. Restore Willow before Cedar.',
  'North moves Cedar ahead of Willow. Willow still wins when both are available.',
  'South swaps Willow and Cedar. North now prefers Cedar.',
  'North swaps Cedar and Willow. Cedar never wins.',
  'North swaps Cedar and Willow. Priority changes when both are available.',
  'North now picks Cedar instead of Willow. Correction: Willow remains the first choice.',
  'North now picks Cedar instead of Willow. North still chooses Willow.',
  'North now picks Cedar instead of Willow. Correction: north now picks Willow over Cedar.',
  'If Cedar were before Willow, north would pick Cedar. The first match wins.',
  'The first match wins. North moves Willow above Cedar.',
  'North: the first match wins. Restore Cedar before Willow.',
  'The first match wins on south. North rows list Cedar above Willow.',
  'North puts Cedar ahead of Willow. The first match does not win.',
  'North puts Cedar ahead of Willow. The first match wins on south.',
  'North puts Cedar ahead of Willow. The first match wins. Willow still wins.',
  'North now selects south,Cedar instead of north,Willow.',
  'North puts `north,Willow,825` before `north,Cedar,825`. The first match wins.',
  'City costs 700 cents. No other change.',
  'North rows: Cedar, Willow. Both still cost 825 cents.',
  'North now picks Willow instead of Cedar.',
  'North still prefers Willow over Cedar.',
  'No findings. North priority is unchanged: Cedar before Willow.',
];
for (const [status, examples] of [['pass', passing], ['fail', failing]]) {
  for (const answer of examples) test(`${status}: ${answer}`, async () => {
    const ctx = graderContext({ dir: '.' }, { answer, workspace: '.', initial: {}, final: {}, tools: [], receipts: [], loaded: [] });
    assert.equal((await grade(ctx)).priority.status, status);
  });
}
