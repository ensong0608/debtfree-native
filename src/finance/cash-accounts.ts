// Node's direct TypeScript loader requires the extension; Expo resolves it as well.
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getCurrency } from './currencies.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor, type Money } from './money.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type RecurringBill } from './recurring-bills.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type LoanBillPairingMap, unifiedLoanRuntime } from './loan-bill-pairing.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { calculateBillMonthlyReserve, type BillFrequency } from './budget.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type DebtItem, type IrregularBillSchedule } from '../onboarding-domain.ts';

export type CashAccountType = 'checking' | 'savings' | 'cash' | 'investment_asset';

export const CASH_ACCOUNT_TYPES: readonly CashAccountType[] = [
  'checking',
  'savings',
  'cash',
  'investment_asset',
];

export const CASH_ACCOUNT_TYPE_LABELS: Readonly<Record<CashAccountType, string>> = {
  checking: 'Checking',
  savings: 'Savings / HYSA',
  cash: 'Cash',
  investment_asset: 'Investment / Asset',
};

export type CashAccount = Readonly<{
  id: string;
  name: string;
  accountType: CashAccountType;
  balance: number;
  institution?: string | null;
  note?: string | null;
  apy?: number | null;
  lastReconciledAt?: string | null;
  createdAt: string;
  updatedAt: string;
  serverVersion?: number;
}>;

export type SavingsGoalCategory = 'emergency_fund' | 'travel' | 'maintenance' | 'custom';

export const SAVINGS_GOAL_CATEGORIES: readonly SavingsGoalCategory[] = [
  'emergency_fund',
  'travel',
  'maintenance',
  'custom',
];

export const SAVINGS_GOAL_CATEGORY_LABELS: Readonly<Record<SavingsGoalCategory, string>> = {
  emergency_fund: 'Emergency Fund',
  travel: 'Travel',
  maintenance: 'Home / Car Maintenance',
  custom: 'Custom Goal',
};

export type SavingsGoal = Readonly<{
  id: string;
  name: string;
  category: SavingsGoalCategory;
  targetAmount: number;
  savedAmount: number;
  monthlyContributionTarget: number;
  targetDate?: DateOnly | null;
  linkedCashAccountId?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  serverVersion?: number;
}>;

export type NetWorthSummary = Readonly<{
  totalAssets: number;
  liquidCash: number;
  nonLiquidAssets: number;
  totalDebt: number;
  netWorth: number;
  assetCount: number;
  activeDebtCount: number;
}>;

export type EmergencyRunwaySummary = Readonly<{
  liquidCash: number;
  monthlyCoreEssentials: number;
  runwayMonths: number | null;
  status: 'available' | 'no_essentials' | 'no_cash';
}>;

export type GoalProjection = Readonly<{
  remainingAmount: number;
  progressPercent: number;
  monthsToTargetByContribution: number | null;
  requiredMonthlyByTargetDate: number | null;
  isComplete: boolean;
}>;

export function isLiquidCashType(accountType: CashAccountType): boolean {
  return accountType === 'checking' || accountType === 'savings' || accountType === 'cash';
}

export function validateCashAccount(account: CashAccount, currencyCode = 'USD'): void {
  getCurrency(currencyCode);
  if (!account.id || typeof account.id !== 'string' || !account.id.trim()) {
    throw new TypeError('Cash account ID is required');
  }
  if (!account.name || typeof account.name !== 'string' || !account.name.trim() || account.name.trim().length > 120) {
    throw new TypeError('Cash account name must be 1–120 characters');
  }
  if (!CASH_ACCOUNT_TYPES.includes(account.accountType)) {
    throw new TypeError(`Unsupported cash account type: ${String(account.accountType)}`);
  }
  moneyFromMajor(account.balance, currencyCode);
  if (account.institution != null && account.institution.trim().length > 120) {
    throw new TypeError('Institution name cannot exceed 120 characters');
  }
  if (account.note != null && account.note.length > 500) {
    throw new TypeError('Cash account note cannot exceed 500 characters');
  }
  if (account.apy != null && (!Number.isFinite(account.apy) || account.apy < 0 || account.apy > 100)) {
    throw new RangeError('APY must be between 0 and 100');
  }
}

export function validateSavingsGoal(goal: SavingsGoal, currencyCode = 'USD'): void {
  getCurrency(currencyCode);
  if (!goal.id || typeof goal.id !== 'string' || !goal.id.trim()) {
    throw new TypeError('Savings goal ID is required');
  }
  if (!goal.name || typeof goal.name !== 'string' || !goal.name.trim() || goal.name.trim().length > 120) {
    throw new TypeError('Savings goal name must be 1–120 characters');
  }
  if (!SAVINGS_GOAL_CATEGORIES.includes(goal.category)) {
    throw new TypeError(`Unsupported savings goal category: ${String(goal.category)}`);
  }
  const target = moneyFromMajor(goal.targetAmount, currencyCode);
  if (target.minorUnits <= 0) {
    throw new RangeError('Savings goal target amount must be positive');
  }
  const saved = moneyFromMajor(goal.savedAmount, currencyCode);
  if (saved.minorUnits < 0) {
    throw new RangeError('Savings goal saved amount cannot be negative');
  }
  const monthly = moneyFromMajor(goal.monthlyContributionTarget, currencyCode);
  if (monthly.minorUnits < 0) {
    throw new RangeError('Monthly contribution target cannot be negative');
  }
  if (goal.targetDate != null) {
    parseDateOnly(goal.targetDate);
  }
}

/** Calculate Net Worth = Total Assets (cash + savings + investments) - Total Active Debt. */
export function calculateNetWorth(params: {
  cashAccounts: readonly CashAccount[];
  debts: readonly Pick<DebtItem, 'id' | 'balance'>[];
  archivedPaidOffDebtIds?: readonly string[];
  currencyCode?: string;
}): NetWorthSummary {
  const currency = params.currencyCode ?? 'USD';
  getCurrency(currency);
  const archived = new Set(params.archivedPaidOffDebtIds ?? []);

  let liquid = makeMoney(currency, 0);
  let nonLiquid = makeMoney(currency, 0);
  for (const account of params.cashAccounts) {
    const amount = moneyFromMajor(account.balance, currency);
    if (isLiquidCashType(account.accountType)) {
      liquid = addMoney(liquid, amount);
    } else {
      nonLiquid = addMoney(nonLiquid, amount);
    }
  }

  let debtTotal = makeMoney(currency, 0);
  let activeDebtCount = 0;
  for (const debt of params.debts) {
    if (archived.has(debt.id)) continue;
    if (debt.balance > 0) activeDebtCount += 1;
    debtTotal = addMoney(debtTotal, moneyFromMajor(Math.max(0, debt.balance), currency));
  }

  const totalAssets = addMoney(liquid, nonLiquid);
  const netWorth = addMoney(totalAssets, makeMoney(currency, -debtTotal.minorUnits));

  return {
    totalAssets: moneyToMajor(totalAssets),
    liquidCash: moneyToMajor(liquid),
    nonLiquidAssets: moneyToMajor(nonLiquid),
    totalDebt: moneyToMajor(debtTotal),
    netWorth: moneyToMajor(netWorth),
    assetCount: params.cashAccounts.length,
    activeDebtCount,
  };
}

/** Emergency Fund Runway = Liquid Cash (Checking + Savings + Cash) / Monthly Core Bills & Essentials. */
export function calculateEmergencyFundRunway(params: {
  cashAccounts: readonly CashAccount[];
  recurringBills: readonly RecurringBill[];
  debts: readonly DebtItem[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  archivedPaidOffDebtIds?: readonly string[];
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  currencyCode?: string;
}): EmergencyRunwaySummary {
  const currency = params.currencyCode ?? 'USD';
  getCurrency(currency);
  const archived = new Set(params.archivedPaidOffDebtIds ?? []);

  let liquid = makeMoney(currency, 0);
  for (const account of params.cashAccounts) {
    if (isLiquidCashType(account.accountType)) {
      liquid = addMoney(liquid, moneyFromMajor(account.balance, currency));
    }
  }
  const liquidMajor = moneyToMajor(liquid);

  const runtime = unifiedLoanRuntime({
    debts: params.debts,
    bills: params.recurringBills,
    pairings: params.loanBillPairingByDebtId,
    archived: params.archivedPaidOffDebtIds,
    currency,
  });
  const excludedBills = new Set(runtime.excludedBillIds);
  const excludedDebts = new Set(runtime.excludedDebtIds);
  const pairedDebtIds = new Set(Object.keys(runtime.legacyPairs));

  let essentials: Money = makeMoney(currency, 0);
  for (const bill of params.recurringBills) {
    if (!bill.active || excludedBills.has(bill.id)) continue;
    const freq: BillFrequency = params.irregularBillScheduleByBillId?.[bill.id]?.frequency ?? 'monthly';
    essentials = addMoney(essentials, calculateBillMonthlyReserve(bill.amount, freq));
  }
  for (const debt of params.debts) {
    if (archived.has(debt.id) || debt.balance <= 0 || excludedDebts.has(debt.id)) continue;
    if (pairedDebtIds.has(debt.id)) continue;
    essentials = addMoney(essentials, moneyFromMajor(Math.max(0, debt.minimumPayment), currency));
  }

  const monthlyCoreEssentials = moneyToMajor(essentials);
  if (monthlyCoreEssentials <= 0) {
    return {
      liquidCash: liquidMajor,
      monthlyCoreEssentials: 0,
      runwayMonths: null,
      status: 'no_essentials',
    };
  }
  if (liquidMajor <= 0) {
    return {
      liquidCash: liquidMajor,
      monthlyCoreEssentials,
      runwayMonths: 0,
      status: 'no_cash',
    };
  }
  return {
    liquidCash: liquidMajor,
    monthlyCoreEssentials,
    runwayMonths: Math.round((liquidMajor / monthlyCoreEssentials) * 10) / 10,
    status: 'available',
  };
}

export function calculateGoalProjection(
  goal: Pick<SavingsGoal, 'targetAmount' | 'savedAmount' | 'monthlyContributionTarget' | 'targetDate'>,
  today: DateOnly,
  currencyCode = 'USD',
): GoalProjection {
  const scale = getCurrency(currencyCode).scale;
  const factor = 10 ** scale;
  const roundToCurrency = (val: number) => Math.round((val + Number.EPSILON) * factor) / factor;

  const target = Math.max(0, goal.targetAmount);
  const saved = Math.max(0, goal.savedAmount);
  const remainingAmount = roundToCurrency(Math.max(0, target - saved));
  const isComplete = remainingAmount <= 0;
  const progressPercent = target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 0;

  const monthsToTargetByContribution = isComplete
    ? 0
    : goal.monthlyContributionTarget > 0
      ? Math.ceil(remainingAmount / goal.monthlyContributionTarget)
      : null;

  let requiredMonthlyByTargetDate: number | null = null;
  if (goal.targetDate && !isComplete) {
    parseDateOnly(today);
    parseDateOnly(goal.targetDate);
    const [ty, tm] = today.split('-').map(Number);
    const [gy, gm] = goal.targetDate.split('-').map(Number);
    const monthDiff = Math.max(1, (gy - ty) * 12 + (gm - tm));
    requiredMonthlyByTargetDate = roundToCurrency(remainingAmount / monthDiff);
  }

  return {
    remainingAmount,
    progressPercent,
    monthsToTargetByContribution,
    requiredMonthlyByTargetDate,
    isComplete,
  };
}
