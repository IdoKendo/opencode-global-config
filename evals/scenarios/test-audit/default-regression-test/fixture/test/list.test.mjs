import test from 'node:test';
import assert from 'node:assert/strict';
import { listItems } from '../src/list.mjs';
test('honors an explicit limit', () => {
  assert.deepEqual(listItems([1, 2, 3], { limit: 2 }), [1, 2]);
});
