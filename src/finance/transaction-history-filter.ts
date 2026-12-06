// @ts-ignore TS5097
import { formatPurchaseTagLabel } from './purchase-tags.ts';
// @ts-ignore TS5097: direct Node tests load TypeScript modules by extension.
import { type LedgerTransaction, type TransactionCategory } from './ledger.ts';
import type { HistorySortOption, HistoryTransactionTypeFilter, TransactionsDateFilter } from '../components/TabShellContext';

export function formatTransactionCategoryLabel(category: TransactionCategory): string {
  switch (category) {
    case 'payment':
      return 'Payment';
    case 'purchase':
      return 'Purchase';
    case 'subscription':
      return 'Subscription';
    case 'utilities':
      return 'Utilities';
    case 'interest':
      return 'Interest';
    case 'fee':
      return 'Fee';
    case 'annual_fee':
      return 'Annual Fee';
    case 'refund':
      return 'Refund';
    case 'credit_adjustment':
    case 'balance_adjustment':
      return 'Updated';
    case 'interest_adjustment':
      return 'Interest Adjusted';
    case 'debit_bill':
    case 'debit_spending':
      return 'Debit';
    case 'transfer':
      return 'Transfer';
    case 'cash_deposit':
      return 'Deposit';
    case 'cash_withdrawal':
      return 'Cash Withdrawal';
    case 'goal_contribution':
      return 'Goal Contribution';
    case 'goal_withdrawal':
      return 'Goal Withdrawal';
    default:
      return String(category).replace(/_/g, ' ');
  }
}

export const HISTORY_TYPE_FILTER_OPTIONS: readonly {
  key: HistoryTransactionTypeFilter;
  label: string;
  categories: readonly TransactionCategory[];
}[] = [
  { key: 'payments', label: 'Payments', categories: ['payment'] },
  { key: 'bills', label: 'Bills', categories: ['debit_bill', 'subscription', 'utilities'] },
  { key: 'purchases', label: 'Purchases', categories: ['purchase', 'debit_spending'] },
  { key: 'transfers', label: 'Transfers & Goals', categories: ['transfer', 'cash_deposit', 'cash_withdrawal', 'goal_contribution', 'goal_withdrawal'] },
  { key: 'interest_fees', label: 'Interest & fees', categories: ['interest', 'fee', 'annual_fee'] },
  { key: 'refunds_adjustments', label: 'Refunds & adj.', categories: ['refund', 'credit_adjustment', 'balance_adjustment', 'interest_adjustment'] },
];

export const DEBT_ACCOUNT_TYPE_FILTER_OPTIONS = HISTORY_TYPE_FILTER_OPTIONS.filter(
  option => option.key !== 'transfers',
);

export const HISTORY_SORT_OPTIONS: readonly (readonly [HistorySortOption, string])[] = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['highest_amount', 'Highest amount'],
  ['lowest_amount', 'Lowest amount'],
] as const;

const LONG_MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export function formatHistoryPeriodLabel(dateFilter: TransactionsDateFilter, currentMonthStr: string): string {
  if (dateFilter.scope === 'lifetime') return 'Lifetime';
  if (dateFilter.scope === 'year') return dateFilter.value;
  const target = dateFilter.value || currentMonthStr;
  return LONG_MONTH_FMT.format(new Date(`${target}-01T12:00:00`));
}

export function earliestTransactionYear(transactions: readonly LedgerTransaction[], currentYear: string | number): number {
  const currentYearNum = Number(currentYear) || new Date().getFullYear();
  let earliestYearNum = currentYearNum;
  for (let i = 0; i < transactions.length; i += 1) {
    const tx = transactions[i];
    if (tx.deletedAt != null) continue;
    const txYear = Number(tx.date.slice(0, 4));
    if (Number.isInteger(txYear) && txYear >= 1970 && txYear < earliestYearNum) {
      earliestYearNum = txYear;
    }
  }
  return earliestYearNum;
}

function compareDateNewest(a: LedgerTransaction, b: LedgerTransaction): number {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
}

/** Filters transactions by active status, period scope, category type chips, and optional text query. */
export function filterTransactionsByHistoryCriteria(params: {
  transactions: readonly LedgerTransaction[];
  period: TransactionsDateFilter;
  currentMonthStr: string;
  types: readonly HistoryTransactionTypeFilter[];
  query?: string;
  extraSearchText?: (tx: LedgerTransaction) => string;
}): LedgerTransaction[] {
  const { transactions, period, currentMonthStr, types, query = '', extraSearchText } = params;
  const selectedMonth = period.value || currentMonthStr;
  const trimmedSearch = query.trim().toLowerCase();

  return transactions.filter(tx => {
    if (tx.deletedAt != null) return false;
    if (period.scope === 'month' && !tx.date.startsWith(selectedMonth)) return false;
    if (period.scope === 'year' && !tx.date.startsWith(period.value)) return false;
    if (types.length > 0) {
      const matchesType = types.some(type =>
        HISTORY_TYPE_FILTER_OPTIONS.find(option => option.key === type)?.categories.includes(tx.category),
      );
      if (!matchesType) return false;
    }
    if (trimmedSearch) {
      const categoryLabel = formatTransactionCategoryLabel(tx.category).toLowerCase();
      const matchesDefault =
        tx.payee.toLowerCase().includes(trimmedSearch) ||
        tx.category.toLowerCase().includes(trimmedSearch) ||
        categoryLabel.includes(trimmedSearch) ||
        formatPurchaseTagLabel(tx.purchaseTag).toLowerCase().includes(trimmedSearch) ||
        Boolean(tx.memo?.toLowerCase().includes(trimmedSearch));
      const matchesExtra = extraSearchText ? extraSearchText(tx).toLowerCase().includes(trimmedSearch) : false;
      if (!matchesDefault && !matchesExtra) return false;
    }
    return true;
  });
}

/** Sorts filtered history transactions deterministically by date or amount. */
export function sortHistoryTransactions(
  transactions: readonly LedgerTransaction[],
  sort: HistorySortOption,
): LedgerTransaction[] {
  return [...transactions].sort((a, b) => {
    if (sort === 'oldest') return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
    if (sort === 'highest_amount') return b.amount.minorUnits - a.amount.minorUnits || compareDateNewest(a, b);
    if (sort === 'lowest_amount') return a.amount.minorUnits - b.amount.minorUnits || compareDateNewest(a, b);
    return compareDateNewest(a, b);
  });
}
