import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACKING_MODE_OPTIONS,
  loadTrackingMode,
  normalizeTrackingMode,
  parseTrackingMode,
  saveTrackingMode,
  trackingModeStorageKey,
} from '../src/tracking-mode.ts';

test('Focus offers Debt and Debt & Assets only', () => {
  assert.deepEqual(TRACKING_MODE_OPTIONS, [
    { value: 'debt', label: 'Debt' },
    { value: 'all', label: 'Debt & Assets' },
  ]);
});

test('legacy Assets focus values normalize to Debt & Assets', async () => {
  assert.equal(parseTrackingMode('assets'), 'all');
  assert.equal(normalizeTrackingMode('assets'), 'all');
  const values = new Map([[trackingModeStorageKey('legacy-owner'), 'assets']]);
  const store = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
  };
  assert.equal(await loadTrackingMode('legacy-owner', store), 'all');
  await saveTrackingMode('legacy-owner', 'assets', store);
  assert.equal(values.get(trackingModeStorageKey('legacy-owner')), 'all');
  assert.equal(await loadTrackingMode('legacy-owner', store), 'all');
});
