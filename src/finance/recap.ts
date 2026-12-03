import {
  type DebtItem,
  type PayoffStrategy,
} from '../onboarding-domain';
import { getCurrency } from './currencies';
import { moneyFromMajor, type Money } from './money';
import type { LedgerTransaction } from './ledger';

export type MonthlyDebtRecap = {
  month: string;
  totalDebtPaid: number;
  minimumsCovered: number;
  extraPaid: number;
  newCharges: number;
  interestAndFees: number;
  refunds: number;
  debtBalanceDown: number;
  takeHomeIncome: number | null;
  extraPaidSharePercent: number | null;
  strategyLabel: 'Avalanche' | 'Snowball' | 'Custom';
  hasActivity: boolean;
  accountBreakdowns: {
    accountId: string;
    name: string;
    paid: number;
    extraPaid: number;
    charges: number;
    netReduction: number;
  }[];
};

export type MonthlyDebtRecapParams = {
  month: string;
  transactions: readonly LedgerTransaction[];
  debts: readonly DebtItem[];
  strategy: PayoffStrategy;
  recordedTakeHome?: number;
  currencyCode: string;
};

export type MonthlyDebtRecapTrendParams = Omit<MonthlyDebtRecapParams, 'month' | 'recordedTakeHome'> & {
  currentMonth: string;
};

export type MonthlyDebtRecapTrendPoint = {
  month: string;
  shortLabel: string;
  extraPaid: number;
  debtBalanceDown: number;
  totalDebtPaid: number;
  hasActivity: boolean;
};

const isConfirmedDebtTransaction = (tx: LedgerTransaction, debtById: Map<string, DebtItem>) =>
  !tx.isPending && tx.deletedAt === null && tx.accountId !== null && debtById.has(tx.accountId);

const minorUnits = (amount: Money, currencyCode: string): number => {
  if (amount.currency !== currencyCode) throw new TypeError('Transaction currency does not match recap currency');
  return amount.minorUnits;
};

const toMajor = (minor: number, currencyCode: string): number => minor / 10 ** getCurrency(currencyCode).scale;

const strategyName = (strategy: PayoffStrategy): MonthlyDebtRecap['strategyLabel'] => {
  if (strategy === 'avalanche') return 'Avalanche';
  if (strategy === 'snowball') return 'Snowball';
  return 'Custom';
};

const monthDate = (month: string, parameterName: string): Date => {
  const parts = /^(\d{4})-(\d{2})$/.exec(month);
  if (!parts) throw new TypeError(`${parameterName} must use YYYY-MM format`);
  const date = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, 1));
  if (date.getUTCMonth() !== Number(parts[2]) - 1) throw new TypeError(`${parameterName} must be a valid calendar month`);
  return date;
};

const transactionMonth = (tx: LedgerTransaction): string | null => {
  const month = tx.date.slice(0, 7);
  try {
    monthDate(month, 'transaction date');
    return month;
  } catch {
    return null;
  }
};

/** Summarizes confirmed, recorded debt activity for one calendar month. */
export function summarizeMonthlyDebtRecap(params: MonthlyDebtRecapParams): MonthlyDebtRecap {
  const { month, transactions, debts, strategy, recordedTakeHome, currencyCode } = params;
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  const monthTxs = transactions.filter(tx => tx.date.slice(0, 7) === month && isConfirmedDebtTransaction(tx, debtById));
  const paidByAccountId = new Map<string, number>();
  const chargesByAccountId = new Map<string, number>();
  const interestAndFeesByAccountId = new Map<string, number>();
  const refundsByAccountId = new Map<string, number>();
  const accountActivity = new Set<string>();
  let totalDebtPaidMinor = 0;
  let newChargesMinor = 0;
  let interestAndFeesMinor = 0;
  let refundsMinor = 0;

  for (const tx of monthTxs) {
    const accountId = tx.accountId!;
    const amount = minorUnits(tx.amount, currencyCode);
    accountActivity.add(accountId);
    if (tx.category === 'payment') {
      totalDebtPaidMinor += amount;
      paidByAccountId.set(accountId, (paidByAccountId.get(accountId) ?? 0) + amount);
    } else if (tx.category === 'purchase' || tx.category === 'utilities' || tx.category === 'subscription') {
      newChargesMinor += amount;
      chargesByAccountId.set(accountId, (chargesByAccountId.get(accountId) ?? 0) + amount);
    } else if (tx.category === 'interest' || tx.category === 'fee' || tx.category === 'annual_fee') {
      interestAndFeesMinor += amount;
      interestAndFeesByAccountId.set(accountId, (interestAndFeesByAccountId.get(accountId) ?? 0) + amount);
    } else if (tx.category === 'refund' || tx.category === 'credit_adjustment') {
      refundsMinor += amount;
      refundsByAccountId.set(accountId, (refundsByAccountId.get(accountId) ?? 0) + amount);
    }
  }

  let minimumsCoveredMinor = 0;
  let extraPaidMinor = 0;
  const accountBreakdowns = [...accountActivity].map(accountId => {
    const debt = debtById.get(accountId)!;
    const paidMinor = paidByAccountId.get(accountId) ?? 0;
    const minimumMinor = debt.minimumPayment > 0 ? moneyFromMajor(debt.minimumPayment, currencyCode).minorUnits : 0;
    const accountMinimum = Math.min(paidMinor, minimumMinor);
    const accountExtra = Math.max(0, paidMinor - minimumMinor);
    minimumsCoveredMinor += accountMinimum;
    extraPaidMinor += accountExtra;
    const chargesMinor = chargesByAccountId.get(accountId) ?? 0;
    const accountRefunds = refundsByAccountId.get(accountId) ?? 0;
    const accountInterestAndFees = interestAndFeesByAccountId.get(accountId) ?? 0;
    return {
      accountId,
      name: debt.name,
      paid: toMajor(paidMinor, currencyCode),
      extraPaid: toMajor(accountExtra, currencyCode),
      charges: toMajor(chargesMinor, currencyCode),
      netReduction: toMajor(paidMinor + accountRefunds - chargesMinor - accountInterestAndFees, currencyCode),
    };
  }).sort((a, b) => b.netReduction - a.netReduction || b.paid - a.paid);

  const totalMinor = totalDebtPaidMinor + refundsMinor - newChargesMinor - interestAndFeesMinor;
  const takeHomeIncome = recordedTakeHome !== undefined && Number.isFinite(recordedTakeHome) && recordedTakeHome > 0
    ? recordedTakeHome
    : null;
  const extraPaid = toMajor(extraPaidMinor, currencyCode);

  return {
    month,
    totalDebtPaid: toMajor(totalDebtPaidMinor, currencyCode),
    minimumsCovered: toMajor(minimumsCoveredMinor, currencyCode),
    extraPaid,
    newCharges: toMajor(newChargesMinor, currencyCode),
    interestAndFees: toMajor(interestAndFeesMinor, currencyCode),
    refunds: toMajor(refundsMinor, currencyCode),
    debtBalanceDown: toMajor(totalMinor, currencyCode),
    takeHomeIncome,
    extraPaidSharePercent: takeHomeIncome !== null
      ? (extraPaid > 0 ? Math.round((extraPaid / takeHomeIncome) * 1000) / 10 : 0)
      : null,
    strategyLabel: strategyName(strategy),
    hasActivity: monthTxs.length > 0,
    accountBreakdowns,
  };
}

/** Returns the fixed actuals range from the first tracked debt month through currentMonth. */
export function summarizeMonthlyDebtRecapTrend(params: MonthlyDebtRecapTrendParams): MonthlyDebtRecapTrendPoint[] {
  const current = monthDate(params.currentMonth, 'currentMonth');
  const firstTrackedMonth = resolveFirstTrackedMonth(params.transactions, params.debts, params.currentMonth);
  const first = monthDate(firstTrackedMonth, 'firstTrackedMonth');
  const monthCount = (current.getUTCFullYear() - first.getUTCFullYear()) * 12 + current.getUTCMonth() - first.getUTCMonth() + 1;

  return Array.from({ length: Math.max(1, monthCount) }, (_, index) => {
    const date = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + index, 1));
    const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const recap = summarizeMonthlyDebtRecap({ ...params, month });
    return {
      month,
      shortLabel: new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(date),
      extraPaid: recap.extraPaid,
      debtBalanceDown: recap.debtBalanceDown,
      totalDebtPaid: recap.totalDebtPaid,
      hasActivity: recap.hasActivity,
    };
  });
}

/** Finds the earliest confirmed debt activity month up to currentMonth. */
export function resolveFirstTrackedMonth(
  transactions: readonly LedgerTransaction[],
  debts: readonly DebtItem[],
  currentMonth: string,
): string {
  monthDate(currentMonth, 'currentMonth');
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  let earliestMonth: string | null = null;
  for (const tx of transactions) {
    const txMonth = transactionMonth(tx);
    if (txMonth === null || txMonth > currentMonth || !isConfirmedDebtTransaction(tx, debtById)) continue;
    if (earliestMonth === null || txMonth < earliestMonth) earliestMonth = txMonth;
  }
  return earliestMonth ?? currentMonth;
}

/** Selects the latest completed month with confirmed debt activity. */
export function resolveDefaultRecapMonth(
  transactions: readonly LedgerTransaction[],
  debts: readonly DebtItem[],
  currentMonth: string,
): string {
  monthDate(currentMonth, 'currentMonth');
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  let latestMonth: string | null = null;
  for (const tx of transactions) {
    const txMonth = transactionMonth(tx);
    if (txMonth === null || txMonth >= currentMonth || !isConfirmedDebtTransaction(tx, debtById)) continue;
    if (latestMonth === null || txMonth > latestMonth) latestMonth = txMonth;
  }
  return latestMonth ?? currentMonth;
}
