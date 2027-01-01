import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName } from '../src/names.mjs';

test('joins first and last names', () => {
  assert.equal(displayName('Ada', 'Lovelace'), 'Ada Lovelace');
});
