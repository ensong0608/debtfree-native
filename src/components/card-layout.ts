import type { TrackingMode } from '../tracking-mode';
/* eslint-disable @typescript-eslint/no-require-imports -- Native modules must remain lazy for Node consumers. */
export const CARD_LAYOUT_TABS = ['home', 'accounts', 'budget', 'progress'] as const;
export type CardLayoutTab = typeof CARD_LAYOUT_TABS[number];
export type TabCardLayout = { order: string[] };
export type CardLayoutPreferences = {
  version: 1;
  tabs: Partial<Record<CardLayoutTab, TabCardLayout>>;
};
export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

const EMPTY_TAB_LAYOUT: TabCardLayout = { order: [] };
const layoutWrites = new Map<string, Promise<CardLayoutPreferences>>();
type CardLayoutListener = (owner: string, tab?: CardLayoutTab) => void;
const layoutListeners = new Set<CardLayoutListener>();

/** Hex-encodes the owner key so SecureStore key rules (no colons) are always satisfied. */
export const cardLayoutStorageKey = (owner: string) =>
  `card-layout.${Array.from(owner, c => c.codePointAt(0)!.toString(16)).join('-')}`;

function secureStore(): KeyValueStore {
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  return {
    getItem: key => store.getItemAsync(key),
    setItem: (key, value) => store.setItemAsync(key, value),
  };
}

function dedupeStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

function isCardLayoutTab(value: string): value is CardLayoutTab {
  return (CARD_LAYOUT_TABS as readonly string[]).includes(value);
}

/** Parses persisted card layout preferences, falling back cleanly on missing or invalid JSON. */
export function parseCardLayoutPreferences(raw: string | null): CardLayoutPreferences {
  if (!raw) return { version: 1, tabs: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<CardLayoutPreferences> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1 || !parsed.tabs || typeof parsed.tabs !== 'object') {
      return { version: 1, tabs: {} };
    }
    const tabs: Partial<Record<CardLayoutTab, TabCardLayout>> = {};
    for (const [key, value] of Object.entries(parsed.tabs)) {
      if (!isCardLayoutTab(key) || !value || typeof value !== 'object') continue;
      const entry = value as Partial<TabCardLayout>;
      tabs[key] = {
        order: dedupeStrings(entry.order),
      };
    }
    return { version: 1, tabs };
  } catch {
    return { version: 1, tabs: {} };
  }
}

/** Preserves saved order for IDs still available and appends any newly available IDs in default order. */
export function resolveOrderedCardIds(availableIds: readonly string[], savedOrder?: readonly string[]): string[] {
  const availableSet = new Set(availableIds);
  const seen = new Set<string>();
  const resolved: string[] = [];
  if (savedOrder) {
    for (const id of savedOrder) {
      if (availableSet.has(id) && !seen.has(id)) {
        seen.add(id);
        resolved.push(id);
      }
    }
  }
  for (const id of availableIds) {
    if (!seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  }
  return resolved;
}

/** Moves `fromId` to the position currently occupied by `toId`. */
export function moveCardInOrder(order: readonly string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return [...order];
  const fromIndex = order.indexOf(fromId);
  const toIndex = order.indexOf(toId);
  if (fromIndex === -1 || toIndex === -1) return [...order];
  const next = [...order];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/** Returns true when a tab's saved layout changes the default card order. */
export function hasCustomTabLayout(layout: TabCardLayout, availableIds: readonly string[]): boolean {
  const resolved = resolveOrderedCardIds(availableIds, layout.order);
  return resolved.some((id, index) => id !== availableIds[index]);
}

/** Subscribes to card layout changes or resets; returns an unsubscribe callback. */
export function subscribeCardLayoutReset(listener: CardLayoutListener): () => void {
  layoutListeners.add(listener);
  return () => {
    layoutListeners.delete(listener);
  };
}

/** Notifies mounted listeners that card layouts for `owner` were updated or reset. */
export function notifyCardLayoutChanged(owner: string, tab?: CardLayoutTab): void {
  for (const listener of Array.from(layoutListeners)) {
    try {
      listener(owner, tab);
    } catch {
      // Ignore individual listener errors so all subscribers still receive updates.
    }
  }
}

export async function loadCardLayoutPreferences(owner: string, store?: KeyValueStore): Promise<CardLayoutPreferences> {
  let raw: string | null;
  try {
    raw = await (store ?? secureStore()).getItem(cardLayoutStorageKey(owner));
  } catch (error) {
    if (!store && typeof navigator === 'undefined') return { version: 1, tabs: {} };
    throw error;
  }
  return parseCardLayoutPreferences(raw);
}

async function queueLayoutWrite(
  owner: string,
  store: KeyValueStore | undefined,
  mutate: (current: CardLayoutPreferences) => CardLayoutPreferences,
): Promise<CardLayoutPreferences> {
  const adapter = store ?? secureStore();
  const key = cardLayoutStorageKey(owner);
  const previous = layoutWrites.get(key);
  const write = (async () => {
    const current = (await previous?.catch(() => null)) ?? await loadCardLayoutPreferences(owner, adapter);
    const next = mutate(current);
    await adapter.setItem(key, JSON.stringify(next));
    return next;
  })();
  layoutWrites.set(key, write);
  try {
    return await write;
  } finally {
    if (layoutWrites.get(key) === write) layoutWrites.delete(key);
  }
}

export async function saveCardLayoutPreferences(
  owner: string,
  preferences: CardLayoutPreferences,
  store?: KeyValueStore,
): Promise<CardLayoutPreferences> {
  const next = await queueLayoutWrite(owner, store, () => preferences);
  notifyCardLayoutChanged(owner);
  return next;
}

export async function loadTabCardLayout(
  owner: string,
  tab: CardLayoutTab,
  store?: KeyValueStore,
): Promise<TabCardLayout> {
  const prefs = await loadCardLayoutPreferences(owner, store);
  const saved = prefs.tabs[tab];
  return saved ? { order: [...saved.order] } : { ...EMPTY_TAB_LAYOUT, order: [] };
}

export async function saveTabCardLayout(
  owner: string,
  tab: CardLayoutTab,
  layout: TabCardLayout,
  store?: KeyValueStore,
): Promise<CardLayoutPreferences> {
  const sanitized: TabCardLayout = {
    order: dedupeStrings(layout.order),
  };
  const next = await queueLayoutWrite(owner, store, current => ({
    version: 1,
    tabs: { ...current.tabs, [tab]: sanitized },
  }));
  notifyCardLayoutChanged(owner, tab);
  return next;
}

export async function resetTabCardLayout(
  owner: string,
  tab: CardLayoutTab,
  store?: KeyValueStore,
): Promise<CardLayoutPreferences> {
  const next = await queueLayoutWrite(owner, store, current => {
    const tabs = { ...current.tabs };
    delete tabs[tab];
    return { version: 1, tabs };
  });
  notifyCardLayoutChanged(owner, tab);
  return next;
}

export async function resetAllCardLayouts(owner: string, store?: KeyValueStore): Promise<void> {
  await queueLayoutWrite(owner, store, () => ({ version: 1, tabs: {} }));
  notifyCardLayoutChanged(owner);
}

export function scopedCardLayoutOwnerKey(baseOwnerKey: string, trackingMode: TrackingMode): string {
  return trackingMode === 'debt' ? baseOwnerKey : `${baseOwnerKey}:${trackingMode}`;
}

export async function resetAllFocusCardLayouts(baseOwnerKey: string, store?: KeyValueStore): Promise<void> {
  await Promise.all((['debt', 'assets', 'all'] as const).map(mode => resetAllCardLayouts(scopedCardLayoutOwnerKey(baseOwnerKey, mode), store)));
}
