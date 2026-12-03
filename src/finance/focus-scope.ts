// Node's direct TypeScript loader requires the extension; Expo resolves it as well.
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type TrackingMode } from '../tracking-mode.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { formatCurrency, type DebtItem } from '../onboarding-domain.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { extractBillIdFromTxId, extractBillIdsFromMemo } from './bill-identity.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type NetWorthSummary } from './cash-accounts.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getCurrency } from './currencies.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { calculateTransactionBalanceDelta, classifyCategoryDirection, isPaidOffAccountArchived, type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { auditLegacyLoanPairings, linkedDebtByBillId, type LoanBillPairingMap } from './loan-bill-pairing.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor } from './money.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type RecurringBill } from './recurring-bills.ts';

export type IncomeConfigurationInput = Readonly<{
  primaryIncomeAmount?: number | null;
  primaryMonthlyIncome?: number | null;
  additionalIncomes?: readonly { amount?: number | null; monthlyAmount?: number | null }[] | null;
  incomeExplicitZero?: boolean;
}>;

export type FocusDebtInput = Pick<DebtItem, 'id' | 'category'> & Partial<DebtItem>;

export type FocusFilterContext = Readonly<{
  debts?: readonly FocusDebtInput[];
  archivedPaidOffDebtIds?: readonly string[];
  recurringBills?: readonly RecurringBill[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  currencyCode?: string;
}>;

export type AssetsHistoryTilesSummary = Readonly<{
  billsPaid: number;
  debitSpending: number;
}>;

export type PrincipalAllocationStatus = 'confirmed' | 'partial' | 'unavailable';

export type AllBalanceActivitySummary = Readonly<{
  totalPayments: number;
  appliedPrincipal: number;
  principalStatus: PrincipalAllocationStatus;
  netBalanceChange: number;
  hasActiveDebt: boolean;
}>;

export type SafeToSpendDisplayState = Readonly<{
  safeToSpend: number;
  netSigned: number;
  shortfallAmount: number;
  status: 'surplus' | 'tight' | 'shortfall' | 'unavailable';
  bufferPercent: number | null;
}>;

export type HomeHeroStatusPill = 'NO INCOME' | 'UNAVAILABLE' | 'AVAILABLE' | 'TIGHT' | 'SHORTFALL';

export type HomeHeroState = Readonly<{
  title: 'Total Cash' | 'Total Assets' | 'Net Worth' | 'Total Debt';
  subtitle: 'Cash & Assets' | 'Assets & Debt' | 'Debt Focus';
  amount: number | null;
  isNotSet: boolean;
  statusPill: HomeHeroStatusPill;
  bufferPercent: number | null;
  segmentFillCount: number;
}>;

export type AccountsHeroState = Readonly<{
  title: string;
  amount: number;
  leftMeta: string | null;
  rightMeta: string | null;
}>;

export type ProgressOutflowTone = 'green' | 'amber' | 'red' | 'paydown';

export type ProgressOutflowState = Readonly<{
  period: 'month' | 'year' | 'lifetime';
  recordedOutflow: number;
  planMargin: number | null;
  outflowPercent: number | null;
  tone: ProgressOutflowTone | null;
}>;

function isPositiveFinite(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeFocusDebts(debts: readonly FocusDebtInput[]): DebtItem[] {
  return debts.map(debt => ({
    id: debt.id,
    name: debt.name ?? '',
    category: debt.category,
    balance: debt.balance ?? 0,
    originalBalance: debt.originalBalance ?? null,
    apr: debt.apr ?? 0,
    minimumPayment: debt.minimumPayment ?? 0,
    dueDay: debt.dueDay ?? null,
    creditLimit: debt.creditLimit ?? null,
    annualFeeAmount: debt.annualFeeAmount,
    annualFeeNextDueDate: debt.annualFeeNextDueDate,
    createdAt: debt.createdAt ?? '1970-01-01T00:00:00Z',
    updatedAt: debt.updatedAt ?? '1970-01-01T00:00:00Z',
    serverVersion: debt.serverVersion,
  }));
}

/** True when any income source is positive or the user explicitly committed $0.00 income. */
export function isIncomeConfigured(params: IncomeConfigurationInput): boolean {
  if (params.incomeExplicitZero === true) return true;
  if (isPositiveFinite(params.primaryIncomeAmount) || isPositiveFinite(params.primaryMonthlyIncome)) return true;
  return Boolean(
    params.additionalIncomes?.some(
      income => isPositiveFinite(income.monthlyAmount) || isPositiveFinite(income.amount),
    ),
  );
}

/**
 * Apply Focus scoping before search, totals, pagination, and export.
 * Assets Focus strictly strips debt rows, non-cash categories, credit-funded bills, and loan-paired bill aliases.
 */
export function filterTransactionsForFocus(
  transactions: readonly LedgerTransaction[],
  trackingMode: TrackingMode,
  context: FocusFilterContext = {},
): readonly LedgerTransaction[] {
  if (trackingMode === 'debt' || trackingMode === 'all') {
    return transactions;
  }

  const {
    debts = [],
    recurringBills = [],
    loanBillPairingByDebtId = {},
    historicalBillIdsByDebtId = {},
    currencyCode,
  } = context;

  const excludedBillIds = new Set<string>();
  for (const bill of recurringBills) {
    if (bill.paymentMethod === 'credit') {
      excludedBillIds.add(bill.id);
    }
  }
  for (const billId of Object.keys(linkedDebtByBillId(loanBillPairingByDebtId))) {
    excludedBillIds.add(billId);
  }
  for (const aliasIds of Object.values(historicalBillIdsByDebtId)) {
    for (const billId of aliasIds) {
      excludedBillIds.add(billId);
    }
  }

  const audit = auditLegacyLoanPairings({
    debts: normalizeFocusDebts(debts),
    recurringBills,
    pairings: loanBillPairingByDebtId,
    currencyCode,
  });
  for (const divergent of audit.divergentLinks) {
    excludedBillIds.add(divergent.bill.id);
  }
  for (const invalid of audit.invalidLinks) {
    if (invalid.billId) excludedBillIds.add(invalid.billId);
    if (invalid.bill?.id) excludedBillIds.add(invalid.bill.id);
  }

  return transactions.filter(tx => {
    if (tx.accountId !== null) return false;
    if (tx.category === 'annual_fee' || classifyCategoryDirection(tx.category) !== 'cash_only') return false;

    const txBillId = extractBillIdFromTxId(tx.id);
    if (txBillId && excludedBillIds.has(txBillId)) return false;

    for (const memoBillId of extractBillIdsFromMemo(tx.memo)) {
      if (excludedBillIds.has(memoBillId)) return false;
    }
    return true;
  });
}

/** Compute Assets Focus History summary tiles from confirmed cash-only scoped transactions. */
export function summarizeAssetsHistoryTiles(
  scopedTransactions: readonly LedgerTransaction[],
  currencyCode = 'USD',
): AssetsHistoryTilesSummary {
  getCurrency(currencyCode);
  let billsPaid = makeMoney(currencyCode, 0);
  let debitSpending = makeMoney(currencyCode, 0);

  for (const tx of scopedTransactions) {
    if (tx.deletedAt !== null || tx.isPending || tx.source === 'reconciliation') continue;
    if (tx.amount.currency !== currencyCode || tx.amount.minorUnits <= 0) continue;
    if (tx.category === 'debit_bill') {
      billsPaid = addMoney(billsPaid, tx.amount);
    } else if (tx.category === 'debit_spending') {
      debitSpending = addMoney(debitSpending, tx.amount);
    }
  }

  return {
    billsPaid: moneyToMajor(billsPaid),
    debitSpending: moneyToMajor(debitSpending),
  };
}

/**
 * Summarize Balance Activity across all debt categories (Credit card, Personal loan, Auto loan, Mortgage, etc.).
 * Applied principal is summed strictly from explicit `principalAmount` allocations and never inferred from payments.
 */
export function summarizeAllBalanceActivity(params: {
  month: string;
  transactions: readonly LedgerTransaction[];
  debts: readonly FocusDebtInput[];
  archivedPaidOffDebtIds?: readonly string[];
  currencyCode?: string;
}): AllBalanceActivitySummary {
  const {
    month,
    transactions,
    debts,
    archivedPaidOffDebtIds = [],
    currencyCode = 'USD',
  } = params;
  getCurrency(currencyCode);

  const debtById = new Map(debts.map(debt => [debt.id, debt]));
  const hasActiveDebt = debts.some(
    debt => (debt.balance ?? 0) > 0 && !isPaidOffAccountArchived({ id: debt.id, category: debt.category, balance: debt.balance ?? 0 }, archivedPaidOffDebtIds),
  );

  let totalPayments = makeMoney(currencyCode, 0);
  let appliedPrincipal = makeMoney(currencyCode, 0);
  let confirmedPaymentCount = 0;
  let allocatedCount = 0;
  let unallocatedCount = 0;
  let netDeltaMinor = 0;

  for (const tx of transactions) {
    if (tx.deletedAt !== null || tx.isPending) continue;
    if (month !== 'lifetime' && tx.date.slice(0, 7) !== month) continue;
    if (tx.accountId === null) continue;
    const debt = debtById.get(tx.accountId);
    if (!debt || tx.amount.currency !== currencyCode) continue;

    netDeltaMinor += calculateTransactionBalanceDelta(tx, debt.category).minorUnits;

    if (tx.category === 'payment') {
      confirmedPaymentCount += 1;
      totalPayments = addMoney(totalPayments, tx.amount);
      if (tx.principalAmount != null) {
        if (tx.principalAmount.currency !== currencyCode) {
          throw new TypeError(`Currency mismatch: expected ${currencyCode}, payment principal has ${tx.principalAmount.currency}`);
        }
        allocatedCount += 1;
        appliedPrincipal = addMoney(appliedPrincipal, tx.principalAmount);
      } else {
        unallocatedCount += 1;
      }
    }
  }

  const principalStatus: PrincipalAllocationStatus =
    allocatedCount === 0
      ? 'unavailable'
      : confirmedPaymentCount > 0 && unallocatedCount === 0
        ? 'confirmed'
        : 'partial';

  return {
    totalPayments: moneyToMajor(totalPayments),
    appliedPrincipal: moneyToMajor(appliedPrincipal),
    principalStatus,
    netBalanceChange: moneyToMajor(makeMoney(currencyCode, netDeltaMinor)),
    hasActiveDebt,
  };
}

/** Resolve the Home hero title, amount/not-set state, Safe-to-Spend status pill, and 7-segment buffer meter. */
export function resolveHomeHeroState(params: {
  trackingMode: TrackingMode;
  netWorthSummary: NetWorthSummary;
  hasAssetAccounts: boolean;
  hasActiveDebt: boolean;
  hasLiquidAccounts?: boolean;
  safeToSpendDisplay: SafeToSpendDisplayState;
  incomeConfigured: boolean;
}): HomeHeroState {
  const {
    trackingMode,
    netWorthSummary,
    hasAssetAccounts,
    hasActiveDebt,
    hasLiquidAccounts,
    safeToSpendDisplay,
    incomeConfigured,
  } = params;

  const effectiveHasLiquid =
    hasLiquidAccounts ?? (netWorthSummary.liquidCash > 0 || (hasAssetAccounts && netWorthSummary.nonLiquidAssets === 0));

  let title: HomeHeroState['title'];
  let subtitle: HomeHeroState['subtitle'];
  let amount: number | null;
  let isNotSet = false;

  if (trackingMode === 'assets') {
    subtitle = 'Cash & Assets';
    if (!hasAssetAccounts) {
      title = 'Total Cash';
      amount = null;
      isNotSet = true;
    } else if (!effectiveHasLiquid) {
      title = 'Total Assets';
      amount = netWorthSummary.totalAssets;
    } else {
      title = 'Total Cash';
      amount = netWorthSummary.liquidCash;
    }
  } else if (trackingMode === 'all') {
    subtitle = 'Assets & Debt';
    if (hasAssetAccounts && hasActiveDebt) {
      title = 'Net Worth';
      amount = netWorthSummary.netWorth;
    } else if (hasAssetAccounts) {
      title = 'Total Assets';
      amount = netWorthSummary.totalAssets;
    } else if (hasActiveDebt) {
      title = 'Total Debt';
      amount = netWorthSummary.totalDebt;
    } else {
      title = 'Total Assets';
      amount = null;
      isNotSet = true;
    }
  } else {
    subtitle = 'Debt Focus';
    title = 'Total Debt';
    amount = netWorthSummary.totalDebt;
  }

  let statusPill: HomeHeroStatusPill;
  let bufferPercent: number | null;
  let segmentFillCount: number;

  if (!incomeConfigured) {
    statusPill = 'NO INCOME';
    bufferPercent = null;
    segmentFillCount = 0;
  } else if (safeToSpendDisplay.status === 'unavailable') {
    statusPill = 'UNAVAILABLE';
    bufferPercent = null;
    segmentFillCount = 0;
  } else if (safeToSpendDisplay.status === 'surplus') {
    statusPill = 'AVAILABLE';
    bufferPercent = safeToSpendDisplay.bufferPercent;
    segmentFillCount =
      bufferPercent != null && bufferPercent > 0
        ? Math.min(7, Math.max(0, Math.round((bufferPercent / 100) * 7)))
        : 0;
  } else {
    statusPill = safeToSpendDisplay.status === 'tight' ? 'TIGHT' : 'SHORTFALL';
    bufferPercent = safeToSpendDisplay.bufferPercent;
    segmentFillCount = 0;
  }

  return {
    title,
    subtitle,
    amount,
    isNotSet,
    statusPill,
    bufferPercent,
    segmentFillCount,
  };
}

/** Resolve the V2.1 132px 3-row Accounts hero contract across Focus modes and filter chips. */
export function resolveAccountsHeroState(params: {
  trackingMode: TrackingMode;
  activeFilter: string;
  netWorthSummary: NetWorthSummary;
  assetCount?: number;
  activeDebtCount?: number;
  paidOffCount?: number;
  categoryDebtBalance?: number;
  paidOffBalance?: number;
  categoryDebtCount?: number;
  currencyCode?: string;
}): AccountsHeroState {
  const {
    trackingMode,
    activeFilter,
    netWorthSummary,
    assetCount = netWorthSummary.assetCount,
    activeDebtCount = netWorthSummary.activeDebtCount,
    paidOffCount = 0,
    categoryDebtBalance = 0,
    paidOffBalance = 0,
    categoryDebtCount,
    currencyCode = 'USD',
  } = params;

  if (trackingMode === 'assets' || activeFilter === 'Cash & Assets') {
    return {
      title: 'Total Assets',
      amount: netWorthSummary.totalAssets,
      leftMeta: null,
      rightMeta: `${assetCount} asset`,
    };
  }

  if (activeFilter === 'Paid Off') {
    return {
      title: 'Paid Off',
      amount: paidOffBalance,
      leftMeta: null,
      rightMeta: `${paidOffCount} paid off`,
    };
  }

  if (activeFilter === 'All') {
    if (trackingMode === 'debt') {
      return {
        title: 'Total Debt',
        amount: netWorthSummary.totalDebt,
        leftMeta: null,
        rightMeta: `${activeDebtCount} debt`,
      };
    }

    if (assetCount > 0 && activeDebtCount > 0) {
      return {
        title: 'Net Worth',
        amount: netWorthSummary.netWorth,
        leftMeta: `Assets ${formatCurrency(netWorthSummary.totalAssets, currencyCode)} · Debt ${formatCurrency(netWorthSummary.totalDebt, currencyCode)}`,
        rightMeta: `${activeDebtCount} debt · ${assetCount} asset`,
      };
    }

    if (assetCount > 0) {
      return {
        title: 'Total Assets',
        amount: netWorthSummary.totalAssets,
        leftMeta: null,
        rightMeta: `${assetCount} asset`,
      };
    }

    if (activeDebtCount > 0) {
      return {
        title: 'Total Debt',
        amount: netWorthSummary.totalDebt,
        leftMeta: null,
        rightMeta: `${activeDebtCount} debt`,
      };
    }

    return {
      title: 'Total Assets',
      amount: 0,
      leftMeta: null,
      rightMeta: '0 asset',
    };
  }

  return {
    title: activeFilter,
    amount: categoryDebtBalance,
    leftMeta: null,
    rightMeta: categoryDebtCount != null ? `${categoryDebtCount} debt` : null,
  };
}

/** Resolve the Progress Outflow gauge state for Month (vs planned income) vs Year/Lifetime (recorded outflow). */
export function resolveProgressOutflowState(params: {
  period: 'month' | 'year' | 'lifetime';
  plannedMonthlyIncome: number;
  incomeConfigured: boolean;
  cashOutflow: number;
  debtPayments?: number;
  currencyCode?: string;
}): ProgressOutflowState {
  const { period, plannedMonthlyIncome, incomeConfigured, cashOutflow, debtPayments = 0, currencyCode = 'USD' } = params;
  getCurrency(currencyCode);

  if (period === 'year' || period === 'lifetime') {
    return {
      period,
      recordedOutflow: cashOutflow,
      planMargin: null,
      outflowPercent: null,
      tone: null,
    };
  }

  const planMarginMinor =
    moneyFromMajor(plannedMonthlyIncome, currencyCode).minorUnits -
    moneyFromMajor(cashOutflow, currencyCode).minorUnits;
  const planMargin = moneyToMajor(makeMoney(currencyCode, planMarginMinor));
  const debtPaymentMinor = moneyFromMajor(debtPayments, currencyCode).minorUnits;
  const debtLedOutflow = planMarginMinor < 0 && debtPaymentMinor >= -planMarginMinor;
  const outflowPercent =
    incomeConfigured && plannedMonthlyIncome > 0
      ? Math.round((cashOutflow / plannedMonthlyIncome) * 100)
      : null;
  const tone: ProgressOutflowTone | null =
    outflowPercent == null
      ? null
      : debtLedOutflow
        ? 'paydown'
        : outflowPercent < 75
          ? 'green'
          : outflowPercent <= 100
            ? 'amber'
            : 'red';

  return {
    period,
    recordedOutflow: cashOutflow,
    planMargin,
    outflowPercent,
    tone,
  };
}
