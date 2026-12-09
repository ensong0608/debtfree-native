import {
  formatCurrency,
  resolveCurrencyOption,
  type DebtCategory,
  type DebtItem,
  type PayoffStrategy,
} from '../onboarding-domain';
import { getCurrency } from './currencies';
import { moneyFromMajor, type Money } from './money';
import { calculateTransactionBalanceDelta, isPaidOffAccountArchived, type LedgerTransaction } from './ledger';
import type { ScheduledObligationRow } from './payment-matching';
import type { MonthlyFollowThroughEntry } from './v5-extensions';

export type AccountHealthSummary = {
  tone: 'positive' | 'caution' | 'neutral';
  headline: string;
  detail: string;
};

export type MonthlyDebtRecap = {
  month: string;
  totalDebtPaid: number;
  principalPaid: number;
  minimumsCovered: number;
  cardMinimumsRequired: number;
  cardCount: number;
  extraPaid: number;
  newCharges: number;
  interestAndFees: number;
  loanInterestPaid: number;
  escrowPaid: number;
  balanceAdjustments: number;
  refunds: number;
  debtBalanceDown: number;
  hasUnknownLoanSplit: boolean;
  takeHomeIncome: number | null;
  extraPaidSharePercent: number | null;
  strategyLabel: 'Avalanche' | 'Snowball' | 'Custom';
  hasActivity: boolean;
  accountHealth: AccountHealthSummary;
  accountBreakdowns: {
    accountId: string;
    name: string;
    category: DebtCategory;
    paid: number;
    principalPaid: number;
    interestPaid: number;
    escrowPaid: number;
    hasUnknownSplit: boolean;
    extraPaid: number;
    charges: number;
    netReduction: number;
  }[];
};

/** Actual posted interest and fee minor units visible on a saved transaction (never estimates or escrow). */
export function getTransactionVisibleInterestAndFeesMinor(tx: LedgerTransaction, currencyCode?: string): number {
  if (currencyCode && tx.amount.currency !== currencyCode) {
    throw new TypeError('Transaction currency does not match recap currency');
  }
  if (tx.category === 'interest' || tx.category === 'fee' || tx.category === 'annual_fee' || tx.category === 'interest_adjustment') {
    return tx.amount.minorUnits;
  }
  if (tx.category === 'payment') {
    let minor = 0;
    if (tx.interestAmount != null && tx.interestAmount.minorUnits > 0) {
      if (currencyCode && tx.interestAmount.currency !== currencyCode) {
        throw new TypeError('Transaction currency does not match recap currency');
      }
      minor += tx.interestAmount.minorUnits;
    }
    if (tx.feeAmount != null && tx.feeAmount.minorUnits > 0) {
      if (currencyCode && tx.feeAmount.currency !== currencyCode) {
        throw new TypeError('Transaction currency does not match recap currency');
      }
      minor += tx.feeAmount.minorUnits;
    }
    return minor;
  }
  return 0;
}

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

/** Summarizes confirmed, recorded debt activity for one calendar month using ledger balance rules. */
export function summarizeMonthlyDebtRecap(params: MonthlyDebtRecapParams): MonthlyDebtRecap {
  const { month, transactions, debts, strategy, recordedTakeHome, currencyCode } = params;
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  const monthTxs = transactions.filter(tx => tx.date.slice(0, 7) === month && isConfirmedDebtTransaction(tx, debtById));
  const paidByAccountId = new Map<string, number>();
  const principalByAccountId = new Map<string, number>();
  const loanInterestByAccountId = new Map<string, number>();
  const escrowByAccountId = new Map<string, number>();
  const unknownSplitAccounts = new Set<string>();
  const chargesByAccountId = new Map<string, number>();
  const netReductionByAccountId = new Map<string, number>();
  const accountActivity = new Set<string>();
  let totalDebtPaidMinor = 0;
  let principalPaidMinor = 0;
  let newChargesMinor = 0;
  let interestAndFeesMinor = 0;
  let loanInterestMinor = 0;
  let escrowPaidMinor = 0;
  let balanceAdjustmentsMinor = 0;
  let refundsMinor = 0;
  let totalNetReductionMinor = 0;

  for (const tx of monthTxs) {
    const accountId = tx.accountId!;
    const debt = debtById.get(accountId)!;
    const isInstallmentLoan = debt.category === 'Mortgage' || debt.category === 'Auto loan';
    const amount = minorUnits(tx.amount, currencyCode);
    accountActivity.add(accountId);

    const deltaMinor = calculateTransactionBalanceDelta(tx, debt.category).minorUnits;
    const reductionMinor = -deltaMinor;
    totalNetReductionMinor += reductionMinor;
    netReductionByAccountId.set(accountId, (netReductionByAccountId.get(accountId) ?? 0) + reductionMinor);

    interestAndFeesMinor += getTransactionVisibleInterestAndFeesMinor(tx, currencyCode);

    if (tx.category === 'payment') {
      totalDebtPaidMinor += amount;
      paidByAccountId.set(accountId, (paidByAccountId.get(accountId) ?? 0) + amount);
      if (tx.principalAmount != null) {
        const principal = minorUnits(tx.principalAmount, currencyCode);
        principalPaidMinor += principal;
        principalByAccountId.set(accountId, (principalByAccountId.get(accountId) ?? 0) + principal);
      } else if (isInstallmentLoan) {
        unknownSplitAccounts.add(accountId);
      } else {
        principalPaidMinor += amount;
        principalByAccountId.set(accountId, (principalByAccountId.get(accountId) ?? 0) + amount);
      }
      if (tx.interestAmount != null) {
        const interest = minorUnits(tx.interestAmount, currencyCode);
        loanInterestMinor += interest;
        loanInterestByAccountId.set(accountId, (loanInterestByAccountId.get(accountId) ?? 0) + interest);
      }
      if (tx.escrowAmount != null) {
        const escrow = minorUnits(tx.escrowAmount, currencyCode);
        escrowPaidMinor += escrow;
        escrowByAccountId.set(accountId, (escrowByAccountId.get(accountId) ?? 0) + escrow);
      }
    } else if (tx.category === 'purchase' || tx.category === 'utilities' || tx.category === 'subscription') {
      newChargesMinor += amount;
      chargesByAccountId.set(accountId, (chargesByAccountId.get(accountId) ?? 0) + amount);
    } else if (tx.category === 'balance_adjustment') {
      balanceAdjustmentsMinor += amount;
    } else if (tx.category === 'refund' || tx.category === 'credit_adjustment') {
      refundsMinor += amount;
    }
  }

  let minimumsCoveredMinor = 0;
  let cardMinimumsRequiredMinor = 0;
  let cardCount = 0;
  for (const debt of debts) {
    if (debt.category === 'Credit card') {
      cardCount += 1;
      if (debt.minimumPayment > 0) {
        cardMinimumsRequiredMinor += moneyFromMajor(debt.minimumPayment, currencyCode).minorUnits;
      }
    }
  }
  let extraPaidMinor = 0;
  const accountBreakdowns = [...accountActivity].map(accountId => {
    const debt = debtById.get(accountId)!;
    const paidMinor = paidByAccountId.get(accountId) ?? 0;
    const minimumMinor = debt.minimumPayment > 0 ? moneyFromMajor(debt.minimumPayment, currencyCode).minorUnits : 0;
    const accountMinimum = Math.min(paidMinor, minimumMinor);
    const accountExtra = Math.max(0, paidMinor - minimumMinor);
    if (debt.category === 'Credit card') {
      minimumsCoveredMinor += accountMinimum;
    }
    extraPaidMinor += accountExtra;
    const chargesMinor = chargesByAccountId.get(accountId) ?? 0;
    const netReductionMinor = netReductionByAccountId.get(accountId) ?? 0;
    return {
      accountId,
      name: debt.name,
      category: debt.category,
      paid: toMajor(paidMinor, currencyCode),
      principalPaid: toMajor(principalByAccountId.get(accountId) ?? 0, currencyCode),
      interestPaid: toMajor(loanInterestByAccountId.get(accountId) ?? 0, currencyCode),
      escrowPaid: toMajor(escrowByAccountId.get(accountId) ?? 0, currencyCode),
      hasUnknownSplit: unknownSplitAccounts.has(accountId),
      extraPaid: toMajor(accountExtra, currencyCode),
      charges: toMajor(chargesMinor, currencyCode),
      netReduction: toMajor(netReductionMinor, currencyCode),
    };
  }).sort((a, b) => b.netReduction - a.netReduction || b.paid - a.paid);

  const takeHomeIncome = recordedTakeHome !== undefined && Number.isFinite(recordedTakeHome) && recordedTakeHome > 0
    ? recordedTakeHome
    : null;
  const extraPaid = toMajor(extraPaidMinor, currencyCode);
  const debtBalanceDown = toMajor(totalNetReductionMinor, currencyCode);
  const totalDebtPaid = toMajor(totalDebtPaidMinor, currencyCode);
  const hasUnknownLoanSplit = unknownSplitAccounts.size > 0;
  const currencySymbol = resolveCurrencyOption({ currencyCode }).symbol;
  const accountHealth = buildAccountHealthSummary({
    hasActivity: monthTxs.length > 0,
    totalDebtPaid,
    extraPaid,
    debtBalanceDown,
    hasUnknownLoanSplit,
    currencySymbol,
  });

  return {
    month,
    totalDebtPaid,
    principalPaid: toMajor(principalPaidMinor, currencyCode),
    minimumsCovered: toMajor(minimumsCoveredMinor, currencyCode),
    cardMinimumsRequired: toMajor(cardMinimumsRequiredMinor, currencyCode),
    cardCount,
    extraPaid,
    newCharges: toMajor(newChargesMinor, currencyCode),
    interestAndFees: toMajor(interestAndFeesMinor, currencyCode),
    loanInterestPaid: toMajor(loanInterestMinor, currencyCode),
    escrowPaid: toMajor(escrowPaidMinor, currencyCode),
    balanceAdjustments: toMajor(balanceAdjustmentsMinor, currencyCode),
    refunds: toMajor(refundsMinor, currencyCode),
    debtBalanceDown,
    hasUnknownLoanSplit,
    takeHomeIncome,
    extraPaidSharePercent: takeHomeIncome !== null
      ? (extraPaid > 0 ? Math.round((extraPaid / takeHomeIncome) * 1000) / 10 : 0)
      : null,
    strategyLabel: strategyName(strategy),
    hasActivity: monthTxs.length > 0,
    accountHealth,
    accountBreakdowns,
  };
}

function buildAccountHealthSummary(params: {
  hasActivity: boolean;
  totalDebtPaid: number;
  extraPaid: number;
  debtBalanceDown: number;
  hasUnknownLoanSplit: boolean;
  currencySymbol: string;
}): AccountHealthSummary {
  const { hasActivity, debtBalanceDown, currencySymbol } = params;
  const fmt = (val: number) => formatCurrency(Math.abs(val), currencySymbol);
  if (!hasActivity) {
    return {
      tone: 'neutral',
      headline: 'Record a payment this month to see your progress.',
      detail: '',
    };
  }
  if (debtBalanceDown > 0) {
    return {
      tone: 'positive',
      headline: `You paid down ${fmt(debtBalanceDown)}. Keep it going!`,
      detail: '',
    };
  }
  if (debtBalanceDown < 0) {
    return {
      tone: 'caution',
      headline: `Balances rose ${fmt(debtBalanceDown)} — try holding off new charges next month.`,
      detail: '',
    };
  }
  return {
    tone: 'neutral',
    headline: 'Balances held steady — even a small extra payment starts the drop.',
    detail: '',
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
  monthlyFollowThroughByMonth?: Readonly<Record<string, MonthlyFollowThroughEntry>>,
): string {
  monthDate(currentMonth, 'currentMonth');
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  let earliestMonth: string | null = null;
  for (const tx of transactions) {
    const txMonth = transactionMonth(tx);
    if (txMonth === null || txMonth > currentMonth || !isConfirmedDebtTransaction(tx, debtById)) continue;
    if (earliestMonth === null || txMonth < earliestMonth) earliestMonth = txMonth;
  }
  for (const [month, entry] of Object.entries(monthlyFollowThroughByMonth ?? {})) {
    if (entry.goalKind !== 'debt_extra' || month > currentMonth) continue;
    try { monthDate(month, 'agreement month'); } catch { continue; }
    if (earliestMonth === null || month < earliestMonth) earliestMonth = month;
  }
  return earliestMonth ?? currentMonth;
}

/** Extra payments assigned to a billing cycle, independent of posting month. */
export function calculateMonthlyCycleExtraMinorUnits(transactions: readonly LedgerTransaction[], debts: readonly DebtItem[], month: string, currencyCode: string): number {
  monthDate(month, 'month');
  const paid = new Map<string, number>();
  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  for (const tx of transactions) {
    if (tx.category !== 'payment' || !isConfirmedDebtTransaction(tx, debtById) || (tx.appliesToDate ?? tx.date).slice(0, 7) !== month) continue;
    const id = tx.accountId!;
    paid.set(id, (paid.get(id) ?? 0) + minorUnits(tx.amount, currencyCode));
  }
  let extra = 0;
  for (const [id, amount] of paid) {
    extra += Math.max(0, amount - moneyFromMajor(Math.max(0, debtById.get(id)!.minimumPayment), currencyCode).minorUnits);
  }
  return extra;
}

export function evaluateMonthlyFollowThrough(entry: MonthlyFollowThroughEntry, actualMinorUnits: number): 'met' | 'ahead' | 'short' {
  return actualMinorUnits === entry.targetMinorUnits ? 'met' : actualMinorUnits > entry.targetMinorUnits ? 'ahead' : 'short';
}

export function calculateMonthlyNetSavedMinorUnits(transactions: readonly LedgerTransaction[], month: string, savingsGoalId?: string | null): number {
  monthDate(month, 'month');
  return transactions.reduce((total, tx) => {
    if (tx.isPending || tx.deletedAt !== null || tx.date.slice(0, 7) !== month || (savingsGoalId != null && tx.savingsGoalId !== savingsGoalId)) return total;
    if (tx.category === 'goal_contribution') return total + tx.amount.minorUnits;
    if (tx.category === 'goal_withdrawal') return total - tx.amount.minorUnits;
    return total;
  }, 0);
}

/** Selects the latest completed month with confirmed debt activity. */
export function resolveDefaultRecapMonth(
  transactions: readonly LedgerTransaction[],
  debts: readonly DebtItem[],
  currentMonth: string,
): string {
  monthDate(currentMonth, 'currentMonth');
  void transactions;
  void debts;
  return currentMonth;
}

/** Resolves the selected month's account payment or scheduled commitment label. */
export function resolveSnapshotAccountPaymentLabel(params: {
  debt: DebtItem;
  month: string;
  currencyCode: string;
  currencySymbol: string;
  confirmedPaid: number;
  scheduledRow?: ScheduledObligationRow;
}): string | null {
  const { debt, month, currencyCode, currencySymbol, confirmedPaid, scheduledRow } = params;
  const divisor = 10 ** getCurrency(currencyCode).scale;
  const monthlyRow = scheduledRow?.dueCycleMonth === month ? scheduledRow : undefined;
  const format = (amount: number) => formatCurrency(amount, currencySymbol);
  if (monthlyRow?.state.status === 'paid') {
    const scheduledPaid = monthlyRow.state.confirmedMatch.totalPaid.minorUnits / divisor;
    const actualPaid = Math.max(confirmedPaid, scheduledPaid);
    return actualPaid > 0 ? `Paid ${format(actualPaid)}` : null;
  }
  if (!monthlyRow && confirmedPaid > 0) return `Paid ${format(confirmedPaid)}`;
  if (monthlyRow) {
    const commitmentAmount = monthlyRow.requiredAmount.minorUnits / divisor;
    if (commitmentAmount > 0) {
      return `${debt.category === 'Credit card' ? 'Min' : 'Due'} ${format(commitmentAmount)}`;
    }
  }
  return null;
}

export type SnapshotPaidDownScope = 'credit_cards' | 'non_mortgage' | 'all';

export const SNAPSHOT_PAID_DOWN_SCOPE_LABELS: Readonly<Record<SnapshotPaidDownScope, string>> = {
  credit_cards: 'Credit Cards',
  non_mortgage: 'Cards & Loans',
  all: 'All Debt',
};

export function matchesSnapshotPaidDownScope(category: string, scope: SnapshotPaidDownScope): boolean {
  if (scope === 'credit_cards') return category === 'Credit card';
  if (scope === 'non_mortgage') return category !== 'Mortgage';
  return true;
}

export function resolveAvailableSnapshotPaidDownScopes(
  debts: readonly DebtItem[],
  archivedPaidOffDebtIds: readonly string[] = [],
  rowCategories?: readonly string[],
): SnapshotPaidDownScope[] {
  let hasCreditCards = false;
  let hasNonMortgageLoans = false;
  let hasMortgage = false;

  const recordCategory = (category: string) => {
    if (category === 'Credit card') {
      hasCreditCards = true;
    } else if (category === 'Mortgage') {
      hasMortgage = true;
    } else {
      hasNonMortgageLoans = true;
    }
  };

  for (const debt of debts) {
    if (!isPaidOffAccountArchived(debt, archivedPaidOffDebtIds)) {
      recordCategory(debt.category);
    }
  }
  if (rowCategories) {
    for (const category of rowCategories) {
      recordCategory(category);
    }
  }

  const scopes: SnapshotPaidDownScope[] = [];
  if (hasCreditCards) scopes.push('credit_cards');
  if (hasNonMortgageLoans) scopes.push('non_mortgage');
  if (hasMortgage || (!hasCreditCards && !hasNonMortgageLoans)) scopes.push('all');
  return scopes;
}

export function resolveEffectiveSnapshotPaidDownScope(
  selected: SnapshotPaidDownScope,
  available: readonly SnapshotPaidDownScope[],
): SnapshotPaidDownScope {
  return available.includes(selected) ? selected : (available[0] ?? 'all');
}

export function getNextSnapshotPaidDownScope(
  current: SnapshotPaidDownScope,
  available: readonly SnapshotPaidDownScope[],
): SnapshotPaidDownScope {
  if (available.length === 0) return 'all';
  const effective = resolveEffectiveSnapshotPaidDownScope(current, available);
  const currentIndex = available.indexOf(effective);
  return available[(currentIndex + 1) % available.length] ?? available[0] ?? 'all';
}

export function calculateScopedSnapshotGoalPercent(params: {
  scope: SnapshotPaidDownScope;
  paidInScope: number;
  debts: readonly DebtItem[];
  archivedPaidOffDebtIds?: readonly string[];
  plannedMonthlyPayment?: number | null;
  extraMonthlyPayment?: number | null;
}): number | null {
  const {
    scope,
    paidInScope,
    debts,
    archivedPaidOffDebtIds = [],
    plannedMonthlyPayment,
    extraMonthlyPayment,
  } = params;
  if (plannedMonthlyPayment == null || !Number.isFinite(plannedMonthlyPayment) || plannedMonthlyPayment <= 0) {
    return null;
  }
  const activeDebts = debts.filter(debt => !isPaidOffAccountArchived(debt, archivedPaidOffDebtIds));
  const extra =
    extraMonthlyPayment != null && Number.isFinite(extraMonthlyPayment) && extraMonthlyPayment >= 0
      ? extraMonthlyPayment
      : Math.max(
          0,
          plannedMonthlyPayment -
            activeDebts
              .filter(debt => matchesSnapshotPaidDownScope(debt.category, 'non_mortgage'))
              .reduce((sum, debt) => sum + Math.max(0, debt.minimumPayment), 0),
        );
  const scopedMinimums = activeDebts
    .filter(debt => matchesSnapshotPaidDownScope(debt.category, scope))
    .reduce((sum, debt) => sum + Math.max(0, debt.minimumPayment), 0);
  const scopedTarget = scopedMinimums + extra;
  if (scopedTarget <= 0) return null;
  const safePaid = Number.isFinite(paidInScope) ? paidInScope : 0;
  return Math.max(0, Math.round((safePaid / scopedTarget) * 100));
}
