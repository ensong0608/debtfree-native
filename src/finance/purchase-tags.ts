// @ts-ignore TS5097
import { extractBillIdFromTxId, extractBillIdsFromMemo } from './bill-identity.ts';
// @ts-ignore TS5097
import type { LedgerTransaction } from './ledger.ts';

export type PurchaseTag = 'groceries' | 'shopping';
export const PURCHASE_TAG_OPTIONS = [
  { value: 'groceries', label: 'Groceries', budgetCategoryKey: 'custom:groceries' },
  { value: 'shopping', label: 'Shopping', budgetCategoryKey: 'custom:shopping' },
] as const;
export function isPurchaseTag(value: unknown): value is PurchaseTag { return value === 'groceries' || value === 'shopping'; }
export function formatPurchaseTagLabel(value: PurchaseTag | null | undefined): string { return value === 'groceries' ? 'Groceries' : value === 'shopping' ? 'Shopping' : ''; }
export function purchaseTagToCategoryKey(value: PurchaseTag): `custom:${PurchaseTag}` { return `custom:${value}`; }
export function transactionHasAnyBillMarker(tx: Pick<LedgerTransaction, 'id' | 'memo'>): boolean { return extractBillIdFromTxId(tx.id) !== null || extractBillIdsFromMemo(tx.memo).size > 0; }
export function isPurchaseTagEligibleTransaction(tx: LedgerTransaction, debtById?: ReadonlyMap<string, { category: string }>): boolean {
  if (transactionHasAnyBillMarker(tx)) return false;
  if (tx.accountId) return tx.category === 'purchase' && debtById?.get(tx.accountId)?.category === 'Credit card';
  return tx.category === 'debit_spending';
}
export function resolveTransactionPurchaseTag(tx: LedgerTransaction, debtById?: ReadonlyMap<string, { category: string }>): PurchaseTag | null {
  return isPurchaseTag(tx.purchaseTag) && isPurchaseTagEligibleTransaction(tx, debtById) ? tx.purchaseTag : null;
}
