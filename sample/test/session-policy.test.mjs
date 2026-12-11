import assert from 'node:assert/strict';
import test from 'node:test';
import { isExpired } from '../src/session-policy.mjs';

const minute = 60_000;

test('an inactive session expires at the inactivity threshold', () => {
  assert.equal(isExpired({ startedAt: 0, lastActiveAt: 10 * minute }, 39 * minute), false);
  assert.equal(isExpired({ startedAt: 0, lastActiveAt: 10 * minute }, 40 * minute), true);
});

test('a recently active session expires at its absolute lifetime', () => {
  const twelveHours = 12 * 60 * minute;
  assert.equal(isExpired({ startedAt: 0, lastActiveAt: twelveHours - minute }, twelveHours - 1), false);
  assert.equal(isExpired({ startedAt: 0, lastActiveAt: twelveHours - minute }, twelveHours), true);
});
