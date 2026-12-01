/* eslint-disable @typescript-eslint/no-require-imports -- Keep native storage lazy for Node consumers. */

export type KeyValueStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

function secureStore(): KeyValueStore {
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  return {
    getItem: key => store.getItemAsync(key),
    setItem: (key, value) => store.setItemAsync(key, value),
  };
}

function toHex(value: string): string {
  return Array.from(value)
    .map(character => (character.codePointAt(0) ?? 0).toString(16))
    .join('-');
}

export const ACCOUNTS_SORT_COUNT = 4;

export function accountsSortStorageKey(owner: string): string {
  return `dfn_accounts_sort_${toHex(owner || 'default')}`;
}

export function parseAccountsSort(raw: string | null | undefined): number {
  const parsed = raw == null ? NaN : Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed < ACCOUNTS_SORT_COUNT ? parsed : 0;
}

const writes = new Map<string, Promise<void>>();

/** Loads the persisted Accounts tab sort index (Name, Balance, APR, Payoff) for an owner. */
export async function loadAccountsSort(owner: string, store?: KeyValueStore): Promise<number> {
  try {
    return parseAccountsSort(await (store ?? secureStore()).getItem(accountsSortStorageKey(owner)));
  } catch {
    return 0;
  }
}

/** Persists the Accounts tab sort index across app restarts, serialized per owner key. */
export async function saveAccountsSort(owner: string, sort: number, store?: KeyValueStore): Promise<void> {
  const next = Number.isInteger(sort) && sort >= 0 && sort < ACCOUNTS_SORT_COUNT ? sort : 0;
  const key = `accountsSort:${owner || 'default'}`;
  const write = (writes.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(() => (store ?? secureStore()).setItem(accountsSortStorageKey(owner), String(next)));
  writes.set(key, write);
  await write;
}
