// Node's direct TypeScript loader requires the extension; Expo resolves it as well.
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getCurrency } from './currencies.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { parseMoney, type Money } from './money.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { parseDateOnly } from './calendar.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type LedgerTransaction, type TransactionCategory, type TransactionSource, type ReconciliationAnchor, validateLedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type CashAccount, type CashAccountType, type SavingsGoal, type SavingsGoalCategory, validateCashAccount, validateSavingsGoal } from './cash-accounts.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type RecurringBill, type RecurringBillCategory, type RecurringBillPaymentMethod } from './recurring-bills.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { canonicalDebtAmount } from '../debt-storage-domain.ts';

export type FinanceSnapshotStatus =
  | 'authoritative'
  | 'authoritative_with_pending_writes'
  | 'cached'
  | 'cached_with_pending_writes';

/** A cache or a server read with unresolved writes is never a fully verified snapshot. */
export function classifyFinanceSnapshot(
  source: 'authoritative' | 'cache',
  hasUnresolvedPendingWrites: boolean,
): FinanceSnapshotStatus {
  if (source === 'authoritative') {
    return hasUnresolvedPendingWrites ? 'authoritative_with_pending_writes' : 'authoritative';
  }
  return hasUnresolvedPendingWrites ? 'cached_with_pending_writes' : 'cached';
}

export function isCompleteAuthoritativeFinanceSnapshot(status: FinanceSnapshotStatus): boolean {
  return status === 'authoritative';
}

export function moneyToCanonicalDecimal(money: Money): string {
  const { scale } = getCurrency(money.currency);
  const divisor = 10 ** scale;
  const units = Math.abs(money.minorUnits);
  return (money.minorUnits < 0 ? '-' : '') + String(Math.floor(units / divisor)) + (scale ? '.' + String(units % divisor).padStart(scale, '0') : '');
}

/** Apply stored local write intents over a remote snapshot without losing them. */
export function mergeFinanceRowsWithPendingWrites<T extends { id: string }>(
  remote: readonly T[],
  pending: Readonly<Record<string, unknown | null>>,
): T[] {
  const merged = new Map(remote.map(row => [row.id, row]));
  for (const [id, row] of Object.entries(pending)) {
    if (row === null) merged.delete(id);
    else merged.set(id, row as T);
  }
  return [...merged.values()];
}

/** Rebase a caller snapshot on cached rows without allowing a stale array to erase
 * work for other row IDs that was serialized after that snapshot was captured. */
export function rebaseFinanceCacheRows<T extends { id: string }>(
  cached: readonly T[],
  supplied: readonly T[],
  overrides: readonly T[] = [],
  removeIds: readonly string[] = [],
): T[] {
  const byId = new Map(cached.map(row => [row.id, row]));
  for (const row of supplied) if (!byId.has(row.id)) byId.set(row.id, row);
  for (const row of overrides) byId.set(row.id, row);
  for (const id of removeIds) byId.delete(id);
  return [...byId.values()];
}

export type SupabaseTransactionRow = {
  id: string;
  user_id: string;
  household_id: string | null;
  account_id: string | null;
  cash_account_id?: string | null;
  to_cash_account_id?: string | null;
  savings_goal_id?: string | null;
  date: string;
  applies_to_date?: string | null;
  amount: string | number;
  category: string;
  payee: string;
  memo: string | null;
  purchase_tag?: string | null;
  source: string;
  reconciled: boolean;
  created_at: string;
  updated_at?: string;
  deleted_at: string | null;
  is_pending?: boolean;
  principal_amount?: string | number | null;
  interest_amount?: string | number | null;
  escrow_amount?: string | number | null;
  fee_amount?: string | number | null;
};

/** Decide whether a disputed local transaction has been committed by comparing the
 * actual financial fields returned by the server (never client timestamps). */
export function matchesConfirmedTransactionRow(
  remote: SupabaseTransactionRow,
  pending: SupabaseTransactionRow,
): boolean {
  const textFields = ['id', 'user_id', 'household_id', 'account_id', 'cash_account_id', 'to_cash_account_id',
    'savings_goal_id', 'date', 'applies_to_date', 'category', 'payee', 'memo', 'purchase_tag', 'source'] as const;
  if (textFields.some(field => (remote[field] ?? null) !== (pending[field] ?? null))) return false;
  if (remote.reconciled !== pending.reconciled) return false;
  const amounts = ['amount', 'principal_amount', 'interest_amount', 'escrow_amount', 'fee_amount'] as const;
  if (amounts.some(field => {
    const a = remote[field];
    const b = pending[field];
    return a == null || b == null ? a != null || b != null : Number(a) !== Number(b);
  })) return false;
  // The database produces its own soft-deletion timestamp.
  return (remote.deleted_at === null) === (pending.deleted_at === null);
}

/** Resolve uncertain writes by readback only; never automatically replay them. */
export function reconcilePendingTransactionRows(
  remote: readonly SupabaseTransactionRow[],
  pending: Readonly<Record<string, unknown | null>>,
): { rows: SupabaseTransactionRow[]; unresolved: Record<string, unknown | null>; confirmedIds: string[] } {
  const unresolved = { ...pending };
  const confirmedIds: string[] = [];
  const byId = new Map(remote.map(row => [row.id, row]));
  for (const [id, intent] of Object.entries(pending)) {
    const observed = byId.get(id);
    if (intent === null ? !observed : !!observed && matchesConfirmedTransactionRow(observed, intent as SupabaseTransactionRow)) {
      delete unresolved[id];
      confirmedIds.push(id);
    }
  }
  return {
    rows: mergeFinanceRowsWithPendingWrites(remote, unresolved),
    unresolved,
    confirmedIds,
  };
}

export type SupabaseRecurringBillRow = {
  id: string;
  user_id: string;
  household_id: string | null;
  name: string;
  category: string;
  amount: string | number;
  due_day: number;
  payment_method: string;
  credit_account_id: string | null;
  auto_post: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export type SupabaseReconciliationAnchorRow = {
  id: string;
  user_id: string;
  household_id: string | null;
  account_id: string;
  as_of_date: string;
  verified_balance: string | number;
  note: string | null;
  created_at: string;
};

const VALID_TRANSACTION_CATEGORIES: ReadonlySet<string> = new Set([
  'purchase',
  'subscription',
  'utilities',
  'interest',
  'fee',
  'annual_fee',
  'interest_adjustment',
  'balance_adjustment',
  'payment',
  'refund',
  'credit_adjustment',
  'debit_bill',
  'debit_spending',
  'transfer',
  'cash_deposit',
  'cash_withdrawal',
  'goal_contribution',
  'goal_withdrawal',
]);

const VALID_TRANSACTION_SOURCES: ReadonlySet<string> = new Set([
  'manual',
  'recurring_bill',
  'reconciliation',
  'system',
]);

const VALID_BILL_CATEGORIES: ReadonlySet<string> = new Set([
  'utilities',
  'subscription',
  'housing',
  'insurance',
  'other_bill',
]);

/** Encode a LedgerTransaction into a Supabase table row representation. */
export function encodeTransactionRow(
  tx: LedgerTransaction,
  userId: string,
  householdId: string | null = null,
): SupabaseTransactionRow {
  validateLedgerTransaction(tx);
  if (!userId || typeof userId !== 'string') throw new TypeError('userId is required');

  const formattedAmount = canonicalDebtAmount(
    moneyToCanonicalDecimal(tx.amount),
    tx.amount.currency,
    false,
  );

  return {
    id: tx.id,
    user_id: userId,
    household_id: householdId,
    account_id: tx.accountId ?? null,
    ...(tx.cashAccountId !== undefined ? { cash_account_id: tx.cashAccountId } : {}),
    ...(tx.toCashAccountId !== undefined ? { to_cash_account_id: tx.toCashAccountId } : {}),
    ...(tx.savingsGoalId !== undefined ? { savings_goal_id: tx.savingsGoalId } : {}),
    date: tx.date,
    applies_to_date: tx.appliesToDate ?? null,
    amount: formattedAmount,
    category: tx.category,
    payee: tx.payee.trim(),
    memo: tx.memo ?? null,
    purchase_tag: tx.purchaseTag ?? null,
    source: tx.source,
    reconciled: Boolean(tx.reconciled),
    created_at: tx.createdAt,
    updated_at: tx.updatedAt ?? tx.createdAt,
    deleted_at: tx.deletedAt ?? null,
    is_pending: tx.isPending ?? false,
    principal_amount: tx.principalAmount
      ? canonicalDebtAmount(moneyToCanonicalDecimal(tx.principalAmount), tx.principalAmount.currency, false)
      : null,
    interest_amount: tx.interestAmount
      ? canonicalDebtAmount(moneyToCanonicalDecimal(tx.interestAmount), tx.interestAmount.currency, false)
      : null,
    escrow_amount: tx.escrowAmount
      ? canonicalDebtAmount(moneyToCanonicalDecimal(tx.escrowAmount), tx.escrowAmount.currency, false)
      : null,
    fee_amount: tx.feeAmount
      ? canonicalDebtAmount(moneyToCanonicalDecimal(tx.feeAmount), tx.feeAmount.currency, false)
      : null,
  };
}

/** Decode a Supabase table row into a strongly-typed LedgerTransaction. */
export function decodeTransactionRow(
  row: SupabaseTransactionRow,
  currency: string,
): LedgerTransaction {
  getCurrency(currency);
  if (!row.id || typeof row.id !== 'string') throw new TypeError('Missing transaction ID');
  const date = parseDateOnly(row.date);

  if (!VALID_TRANSACTION_CATEGORIES.has(row.category)) {
    throw new TypeError(`Invalid transaction category: '${row.category}'`);
  }
  const category = row.category as TransactionCategory;

  const canonicalAmount = canonicalDebtAmount(row.amount, currency, false);
  const amount = parseMoney(canonicalAmount, currency, false);

  if (!VALID_TRANSACTION_SOURCES.has(row.source)) {
    throw new TypeError(`Invalid transaction source: '${row.source}'`);
  }
  const source = row.source as TransactionSource;

  const principalAmount = row.principal_amount != null && row.principal_amount !== ''
    ? parseMoney(canonicalDebtAmount(row.principal_amount, currency, false), currency, false)
    : null;
  const interestAmount = row.interest_amount != null && row.interest_amount !== ''
    ? parseMoney(canonicalDebtAmount(row.interest_amount, currency, false), currency, false)
    : null;
  const escrowAmount = row.escrow_amount != null && row.escrow_amount !== ''
    ? parseMoney(canonicalDebtAmount(row.escrow_amount, currency, false), currency, false)
    : null;
  const feeAmount = row.fee_amount != null && row.fee_amount !== ''
    ? parseMoney(canonicalDebtAmount(row.fee_amount, currency, false), currency, false)
    : null;

  const tx: LedgerTransaction = {
    id: row.id,
    accountId: row.account_id ?? null,
    ...(row.cash_account_id != null ? { cashAccountId: row.cash_account_id } : {}),
    ...(row.to_cash_account_id != null ? { toCashAccountId: row.to_cash_account_id } : {}),
    ...(row.savings_goal_id != null ? { savingsGoalId: row.savings_goal_id } : {}),
    date,
    appliesToDate: row.applies_to_date ? parseDateOnly(row.applies_to_date) : null,
    amount,
    category,
    payee: String(row.payee ?? '').trim(),
    memo: row.memo ?? undefined,
    purchaseTag: row.purchase_tag === 'groceries' || row.purchase_tag === 'shopping' ? row.purchase_tag : null,
    source,
    reconciled: Boolean(row.reconciled),
    createdAt: String(row.created_at ?? ''),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    deletedAt: row.deleted_at ?? null,
    isPending: Boolean(row.is_pending),
    principalAmount,
    interestAmount,
    escrowAmount,
    feeAmount,
  };

  validateLedgerTransaction(tx);
  return tx;
}

/** Encode a RecurringBill into a Supabase table row. */
export function encodeRecurringBillRow(
  bill: RecurringBill,
  userId: string,
  householdId: string | null = null,
  updatedAt: string = new Date().toISOString(),
): SupabaseRecurringBillRow {
  if (!userId || typeof userId !== 'string') throw new TypeError('userId is required');
  if (!bill.id || typeof bill.id !== 'string') throw new TypeError('bill.id is required');
  if (bill.dueDay < 1 || bill.dueDay > 31) throw new RangeError('dueDay must be between 1 and 31');
  if (bill.paymentMethod === 'credit' && !bill.creditAccountId) {
    throw new TypeError('creditAccountId is required when paymentMethod is credit');
  }

  const formattedAmount = canonicalDebtAmount(
    moneyToCanonicalDecimal(bill.amount),
    bill.amount.currency,
    false,
  );

  return {
    id: bill.id,
    user_id: userId,
    household_id: householdId,
    name: bill.name.trim(),
    category: bill.category,
    amount: formattedAmount,
    due_day: bill.dueDay,
    payment_method: bill.paymentMethod,
    credit_account_id: bill.paymentMethod === 'credit' ? (bill.creditAccountId ?? null) : null,
    auto_post: Boolean(bill.autoPost),
    active: Boolean(bill.active),
    created_at: bill.createdAt,
    updated_at: updatedAt,
  };
}

/** Decode a Supabase table row into a RecurringBill. */
export function decodeRecurringBillRow(
  row: SupabaseRecurringBillRow,
  currency: string,
): RecurringBill {
  getCurrency(currency);
  if (!row.id || typeof row.id !== 'string') throw new TypeError('Missing recurring bill ID');
  if (!VALID_BILL_CATEGORIES.has(row.category)) {
    throw new TypeError(`Invalid recurring bill category: '${row.category}'`);
  }
  if (row.payment_method !== 'debit' && row.payment_method !== 'credit') {
    throw new TypeError(`Invalid payment method: '${row.payment_method}'`);
  }
  if (row.due_day < 1 || row.due_day > 31) {
    throw new RangeError(`Invalid due day: ${row.due_day}`);
  }

  const canonicalAmount = canonicalDebtAmount(row.amount, currency, false);
  const amount = parseMoney(canonicalAmount, currency, false);

  return {
    id: row.id,
    name: String(row.name ?? '').trim(),
    category: row.category as RecurringBillCategory,
    amount,
    dueDay: row.due_day,
    paymentMethod: row.payment_method as RecurringBillPaymentMethod,
    creditAccountId: row.credit_account_id ?? undefined,
    autoPost: Boolean(row.auto_post),
    active: Boolean(row.active),
    createdAt: String(row.created_at ?? ''),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

/** Encode a ReconciliationAnchor into a Supabase table row. */
export function encodeReconciliationAnchorRow(
  anchor: ReconciliationAnchor,
  userId: string,
  householdId: string | null = null,
): SupabaseReconciliationAnchorRow {
  if (!userId || typeof userId !== 'string') throw new TypeError('userId is required');
  if (!anchor.id || typeof anchor.id !== 'string') throw new TypeError('anchor.id is required');
  if (!anchor.accountId || typeof anchor.accountId !== 'string') throw new TypeError('accountId is required');

  parseDateOnly(anchor.asOfDate);

  const formattedBalance = canonicalDebtAmount(
    moneyToCanonicalDecimal(anchor.verifiedBalance),
    anchor.verifiedBalance.currency,
    true, // Signed: verified balance can be credit (negative) or liability (positive)
  );

  return {
    id: anchor.id,
    user_id: userId,
    household_id: householdId,
    account_id: anchor.accountId,
    as_of_date: anchor.asOfDate,
    verified_balance: formattedBalance,
    note: anchor.note?.trim() ? anchor.note.trim() : null,
    created_at: anchor.createdAt,
  };
}

/** Decode a Supabase table row into a ReconciliationAnchor. */
export function decodeReconciliationAnchorRow(
  row: SupabaseReconciliationAnchorRow,
  currency: string,
): ReconciliationAnchor {
  getCurrency(currency);
  if (!row.id || typeof row.id !== 'string') throw new TypeError('Missing anchor ID');
  if (!row.account_id || typeof row.account_id !== 'string') throw new TypeError('Missing anchor account_id');

  const asOfDate = parseDateOnly(row.as_of_date);
  const canonicalBalance = canonicalDebtAmount(row.verified_balance, currency, true);
  const verifiedBalance = parseMoney(canonicalBalance, currency, true);

  return {
    id: row.id,
    accountId: row.account_id,
    asOfDate,
    verifiedBalance,
    note: row.note ?? undefined,
    createdAt: String(row.created_at ?? ''),
  };
}

export type SupabaseCashAccountRow = {
  id: string;
  user_id: string | null;
  household_id: string;
  name: string;
  account_type: string;
  balance: string | number;
  institution: string | null;
  note: string | null;
  apy: string | number | null;
  last_reconciled_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export function encodeCashAccountRow(
  account: CashAccount,
  userId: string,
  householdId: string,
  currency: string,
): SupabaseCashAccountRow {
  validateCashAccount(account, currency);
  return {
    id: account.id,
    user_id: userId,
    household_id: householdId,
    name: account.name.trim(),
    account_type: account.accountType,
    balance: canonicalDebtAmount(account.balance, currency, true),
    institution: account.institution?.trim() ? account.institution.trim() : null,
    note: account.note?.trim() ? account.note.trim() : null,
    apy: account.apy ?? null,
    last_reconciled_at: account.lastReconciledAt ?? null,
    version: account.serverVersion ?? 1,
    created_at: account.createdAt,
    updated_at: account.updatedAt,
  };
}

export function decodeCashAccountRow(
  row: SupabaseCashAccountRow,
  currency: string,
): CashAccount {
  getCurrency(currency);
  if (!row.id || typeof row.id !== 'string') throw new TypeError('Missing cash account ID');
  const balance = Number(canonicalDebtAmount(row.balance, currency, true));
  const account: CashAccount = {
    id: row.id,
    name: String(row.name ?? '').trim(),
    accountType: row.account_type as CashAccountType,
    balance,
    institution: row.institution ?? null,
    note: row.note ?? null,
    apy: row.apy != null ? Number(row.apy) : null,
    lastReconciledAt: row.last_reconciled_at ?? null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    serverVersion: Number.isSafeInteger(Number(row.version)) ? Number(row.version) : 1,
  };
  validateCashAccount(account, currency);
  return account;
}

export type SupabaseSavingsGoalRow = {
  id: string;
  user_id: string | null;
  household_id: string;
  name: string;
  category: string;
  target_amount: string | number;
  saved_amount: string | number;
  monthly_contribution_target: string | number;
  target_date: string | null;
  linked_cash_account_id: string | null;
  active: boolean;
  version: number;
  created_at: string;
  updated_at: string;
};

export function encodeSavingsGoalRow(
  goal: SavingsGoal,
  userId: string,
  householdId: string,
  currency: string,
): SupabaseSavingsGoalRow {
  validateSavingsGoal(goal, currency);
  return {
    id: goal.id,
    user_id: userId,
    household_id: householdId,
    name: goal.name.trim(),
    category: goal.category,
    target_amount: canonicalDebtAmount(goal.targetAmount, currency, false),
    saved_amount: canonicalDebtAmount(goal.savedAmount, currency, false),
    monthly_contribution_target: canonicalDebtAmount(goal.monthlyContributionTarget, currency, false),
    target_date: goal.targetDate ?? null,
    linked_cash_account_id: goal.linkedCashAccountId ?? null,
    active: Boolean(goal.active),
    version: goal.serverVersion ?? 1,
    created_at: goal.createdAt,
    updated_at: goal.updatedAt,
  };
}

export function decodeSavingsGoalRow(
  row: SupabaseSavingsGoalRow,
  currency: string,
): SavingsGoal {
  getCurrency(currency);
  if (!row.id || typeof row.id !== 'string') throw new TypeError('Missing savings goal ID');
  const goal: SavingsGoal = {
    id: row.id,
    name: String(row.name ?? '').trim(),
    category: (row.category || 'custom') as SavingsGoalCategory,
    targetAmount: Number(canonicalDebtAmount(row.target_amount, currency, false)),
    savedAmount: Number(canonicalDebtAmount(row.saved_amount, currency, false)),
    monthlyContributionTarget: Number(canonicalDebtAmount(row.monthly_contribution_target, currency, false)),
    targetDate: row.target_date ? parseDateOnly(row.target_date) : null,
    linkedCashAccountId: row.linked_cash_account_id ?? null,
    active: Boolean(row.active),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    serverVersion: Number.isSafeInteger(Number(row.version)) ? Number(row.version) : 1,
  };
  validateSavingsGoal(goal, currency);
  return goal;
}
