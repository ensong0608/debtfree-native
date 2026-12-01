/* eslint-disable @typescript-eslint/no-require-imports -- Keep native storage lazy for Node consumers. */
export type TrackingMode = 'debt' | 'assets' | 'all';
export const DEFAULT_TRACKING_MODE: TrackingMode = 'debt';
export const TRACKING_MODE_OPTIONS = [{ value: 'debt', label: 'Debt' }, { value: 'assets', label: 'Assets' }, { value: 'all', label: 'All' }] as const;
export type KeyValueStore = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
export const normalizeTrackingMode = (value: unknown): TrackingMode => value === 'debt' || value === 'assets' || value === 'all' ? value : DEFAULT_TRACKING_MODE;
export const parseTrackingMode = (raw: string | null | undefined): TrackingMode => normalizeTrackingMode(raw);
export const trackingModeStorageKey = (owner: string) => `tracking-mode.${Array.from(owner, c => c.codePointAt(0)!.toString(16)).join('-')}`;
function secureStore(): KeyValueStore {
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  return { getItem: key => store.getItemAsync(key), setItem: (key, value) => store.setItemAsync(key, value) };
}
const writes = new Map<string, Promise<void>>();
const listeners = new Map<string, Set<(mode: TrackingMode) => void>>();
const incomeListeners = new Map<string, Set<(explicitZero: boolean) => void>>();
const modeWriteKey = (owner: string) => `mode:${owner}`;
const incomeWriteKey = (owner: string) => `income:${owner}`;
export async function loadTrackingMode(owner: string, store?: KeyValueStore): Promise<TrackingMode> {
  await writes.get(modeWriteKey(owner))?.catch(() => {});
  return parseTrackingMode(await (store ?? secureStore()).getItem(trackingModeStorageKey(owner)));
}
export function subscribeTrackingMode(owner: string, listener: (mode: TrackingMode) => void): () => void {
  const group = listeners.get(owner) ?? new Set();
  group.add(listener); listeners.set(owner, group);
  return () => { group.delete(listener); if (!group.size) listeners.delete(owner); };
}
export async function saveTrackingMode(owner: string, mode: TrackingMode, store?: KeyValueStore): Promise<void> {
  const next = normalizeTrackingMode(mode);
  const key = modeWriteKey(owner);
  const write = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(() => (store ?? secureStore()).setItem(trackingModeStorageKey(owner), next));
  writes.set(key, write);
  for (const listener of listeners.get(owner) ?? []) listener(next);
  try { await write; } finally { if (writes.get(key) === write) writes.delete(key); }
}

export const incomeExplicitZeroStorageKey = (owner: string) => `income-explicit-zero.${Array.from(owner, c => c.codePointAt(0)!.toString(16)).join('-')}`;
export async function loadIncomeExplicitZero(owner: string, store?: KeyValueStore): Promise<boolean> {
  await writes.get(incomeWriteKey(owner))?.catch(() => {});
  return (await (store ?? secureStore()).getItem(incomeExplicitZeroStorageKey(owner))) === 'true';
}
export function subscribeIncomeExplicitZero(owner: string, listener: (explicitZero: boolean) => void): () => void {
  const group = incomeListeners.get(owner) ?? new Set();
  group.add(listener); incomeListeners.set(owner, group);
  return () => { group.delete(listener); if (!group.size) incomeListeners.delete(owner); };
}
export async function saveIncomeExplicitZero(owner: string, explicitZero: boolean, store?: KeyValueStore): Promise<void> {
  const key = incomeWriteKey(owner);
  const write = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(() => (store ?? secureStore()).setItem(incomeExplicitZeroStorageKey(owner), String(explicitZero)));
  writes.set(key, write);
  for (const listener of incomeListeners.get(owner) ?? []) listener(explicitZero);
  try { await write; } finally { if (writes.get(key) === write) writes.delete(key); }
}
