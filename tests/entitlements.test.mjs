import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCapabilityAccess } from '../src/entitlements.ts';
import { createDefaultOnboardingData } from '../src/onboarding-domain.ts';
import { createNativeBackup, parseNativeBackup } from '../src/finance/backup.ts';
import { readFileSync } from 'node:fs';

test('baseline capability stays enabled, and upgrade capabilities follow policy', () => {
  for (const mode of ['beta_all_unlocked', 'enforced']) {
    assert.equal(resolveCapabilityAccess('shipped', { mode }), true);
  }
  assert.equal(resolveCapabilityAccess('promo_shield', { mode: 'beta_all_unlocked' }), true);
  assert.equal(resolveCapabilityAccess('promo_shield', { mode: 'enforced' }), false);
  assert.equal(resolveCapabilityAccess('promo_shield', { mode: 'enforced', enabledCapabilities: ['promo_shield'] }), true);
});

test('legacy plans do not grant access', () => {
  for (const selectedPlan of ['premium', 'premium_bank_sync']) {
    assert.equal(resolveCapabilityAccess('promo_shield', { mode: 'enforced', selectedPlan }), false);
  }
});

test('legacy plans survive backup without granting upgrade access', () => {
  const owner = { userId: 'user', householdId: 'house' };
  for (const selectedPlan of ['premium', 'premium_bank_sync']) {
    const onboardingData = { ...createDefaultOnboardingData(owner.userId), householdId: owner.householdId, selectedPlan };
    const backup = createNativeBackup({ ...owner, currency: 'USD', exportedAt: '2026-11-07T00:00:00.000Z', onboardingData, transactions: [], recurringBills: [], reconciliationAnchors: [] }, owner);
    const restored = parseNativeBackup(JSON.stringify(backup), owner).backup;
    assert.equal(restored.onboardingData.selectedPlan, selectedPlan);
    assert.equal(resolveCapabilityAccess('promo_shield', { mode: 'enforced', selectedPlan }), false);
  }
});

test('capability policy has no appearance or tab shell dependency', () => {
  const source = readFileSync(new URL('../src/entitlements.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /NativeAppearance|FiveTabShell|household_settings/);
});

test('default entitlement policy remains the same object across checks', async () => {
  const { DEFAULT_ENTITLEMENT_POLICY, EntitlementContext } = await import('../src/entitlements.ts');
  const original = DEFAULT_ENTITLEMENT_POLICY;
  for (let i = 0; i < 50; i++) assert.equal(resolveCapabilityAccess('promo_shield'), true);
  assert.strictEqual(DEFAULT_ENTITLEMENT_POLICY, original);
  assert.strictEqual(EntitlementContext._currentValue, original);
});
