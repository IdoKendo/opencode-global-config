import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSnooze } from './settings.mjs';

test('custom snooze', () => {
  assert.equal(resolveSnooze({ snoozeMinutes: 5 }), 5);
});

test('explicit immediate delivery', () => {
  assert.equal(resolveSnooze({ snoozeMinutes: 0 }), 0);
});
