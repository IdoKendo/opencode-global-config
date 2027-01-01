import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate } from '../src/dates.mjs';

test('formats UTC dates with one-based months', () => {
  assert.equal(formatDate(new Date('2026-01-04T00:00:00Z')), '2026-01-04');
  assert.equal(formatDate(new Date('2026-12-25T00:00:00Z')), '2026-12-25');
});
