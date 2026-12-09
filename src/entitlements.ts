import { createContext, useContext } from 'react';

export type CapabilityKey = 'shipped' | 'payday_confidence' | 'promo_shield' | 'statement_catch_up' | 'monthly_follow_through';
export type EntitlementMode = 'beta_all_unlocked' | 'enforced';

export interface EntitlementPolicy {
  readonly mode: EntitlementMode;
  readonly enabledCapabilities?: readonly CapabilityKey[];
}

export const DEFAULT_ENTITLEMENT_POLICY: EntitlementPolicy = Object.freeze({ mode: 'beta_all_unlocked' });

/** Existing functionality remains available regardless of the entitlement policy. */
export function resolveCapabilityAccess(capability: CapabilityKey, policy: EntitlementPolicy = DEFAULT_ENTITLEMENT_POLICY): boolean {
  return capability === 'shipped' || policy.mode === 'beta_all_unlocked' || Boolean(policy.enabledCapabilities?.includes(capability));
}

export const EntitlementContext = createContext<EntitlementPolicy>(DEFAULT_ENTITLEMENT_POLICY);

export function useCapability(capability: CapabilityKey): boolean {
  return resolveCapabilityAccess(capability, useContext(EntitlementContext));
}
