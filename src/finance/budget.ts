// @ts-ignore TS5097
import { formatPurchaseTagLabel, purchaseTagToCategoryKey, resolveTransactionPurchaseTag } from './purchase-tags.ts';
// Node's direct TypeScript loader requires the extension; Expo resolves it as well.
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getCurrency } from './currencies.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor, multiplyMoneyRatio, type Money } from './money.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type RecurringBill } from './recurring-bills.ts';
// @ts-ignore TS5097
import { type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097
import { extractBillIdFromTxId, extractBillIdsFromMemo, getTransactionCycleDate } from './payment-matching.ts';
// @ts-ignore TS5097
import { linkedDebtByBillId, type LoanBillPairingMap, unifiedLoanBudgetCategory, unifiedLoanRuntime } from './loan-bill-pairing.ts';
// @ts-ignore TS5097
import { type DebtItem, type IrregularBillSchedule } from '../onboarding-domain.ts';
// @ts-ignore TS5097
import { currentHouseholdMonth } from './calendar.ts';

export function selectBudgetItemsForMonth<T extends { createdAt?: string }>(
  items: readonly T[], month: string, timeZone?: string,
): T[] {
  return items.filter(({ createdAt }) => {
    if (!createdAt) return true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(createdAt)) return createdAt.slice(0, 7) <= month;
    const created = new Date(createdAt);
    return !Number.isFinite(created.getTime()) || currentHouseholdMonth(timeZone, created) <= month;
  });
}

export type MonthlyCashflowSummary = Readonly<{
  totalIncome: number;
  totalDebitBills: number;
  totalCreditBills: number;
  totalDebtPlanPayment: number;
  totalCommitments: number;
  remainingFreeCashflow: number;
  debtPaymentPercent: number;
  debitBillsPercent: number;
  freeCashPercent: number;
  isDeficit: boolean;
}>;

export type CategoryBudgetBreakdown = Readonly<{
  categoryKey: string;
  label: string;
  amount: number;
  percentOfIncome: number;
  count: number;
}>;

export type TrackedDebtToIncomeSummary = Readonly<{
  monthlyDebtMinimums: number;
  ratioPercent: number | null;
}>;

/** DTI-style tracked ratio; deliberately separate from Budget commitments and payoff projections. */
export function calculateTrackedDebtToIncome(params: {
  debts: readonly { category: string; balance: number; minimumPayment: number }[];
  grossMonthlyIncome: number | null;
  currencyCode?: string;
}): TrackedDebtToIncomeSummary {
  const currency = params.currencyCode ?? 'USD';
  getCurrency(currency);
  const monthlyDebtMinimums = params.debts
    .filter(debt => debt.balance > 0)
    .reduce((total, debt) => addMoney(total, moneyFromMajor(debt.minimumPayment, currency)), makeMoney(currency, 0));
  const minimums = moneyToMajor(monthlyDebtMinimums);
  const gross = params.grossMonthlyIncome;
  return {
    monthlyDebtMinimums: minimums,
    ratioPercent: gross != null && Number.isFinite(gross) && gross > 0
      ? Math.round(minimums / gross * 1000) / 10
      : null,
  };
}

/** Budget commitment uses entered minimums for open cards and the entered extra. */
export function selectCardDebtCommitment<T extends { category: string; balance: number; minimumPayment: number }>(
  debts: readonly T[], extraMonthlyPayment: number, currency: string,
): { cards: T[]; extra: number; total: number } {
  const cards = debts.filter(debt => debt.category === 'Credit card' && debt.balance > 0);
  const extraMoney = moneyFromMajor(extraMonthlyPayment, currency);
  const total = cards.reduce((sum, card) => addMoney(sum, moneyFromMajor(card.minimumPayment, currency)), extraMoney);
  return { cards, extra: moneyToMajor(extraMoney), total: moneyToMajor(total) };
}

/** Budget debt-plan commitment includes all active non-Mortgage, non-Auto debts plus extra. */
export function selectDebtPlanCommitment<T extends { category: string; balance: number; minimumPayment: number }>(
  debts: readonly T[], extraMonthlyPayment: number, currency: string,
): { accounts: T[]; cards: T[]; extra: number; total: number } {
  const accounts = debts.filter(
    debt => debt.balance > 0 && debt.category !== 'Mortgage' && debt.category !== 'Auto loan',
  );
  if (accounts.length === 0) return { accounts, cards: accounts, extra: 0, total: 0 };
  const extraMoney = moneyFromMajor(extraMonthlyPayment, currency);
  const total = accounts.reduce((sum, debt) => addMoney(sum, moneyFromMajor(debt.minimumPayment, currency)), extraMoney);
  return { accounts, cards: accounts, extra: moneyToMajor(extraMoney), total: moneyToMajor(total) };
}

/**
 * Separates active credit cards ("Cards") from non-card, non-Mortgage, non-Auto debt ("Other debt")
 * without double-counting minimums or the single payoff-plan extra payment.
 */
export function selectDebtPlanBreakdown<T extends { category: string; balance: number; minimumPayment: number }>(
  debts: readonly T[], extraMonthlyPayment: number, currency: string,
): {
  cards: T[];
  otherDebts: T[];
  accounts: T[];
  extra: number;
  cardsExtra: number;
  otherDebtsExtra: number;
  cardsTotal: number;
  otherDebtsTotal: number;
  total: number;
} {
  const activePlanDebts = debts.filter(
    debt => debt.balance > 0 && debt.category !== 'Mortgage' && debt.category !== 'Auto loan',
  );
  const cards = activePlanDebts.filter(debt => debt.category === 'Credit card');
  const otherDebts = activePlanDebts.filter(debt => debt.category !== 'Credit card');
  if (activePlanDebts.length === 0) {
    return {
      cards: [],
      otherDebts: [],
      accounts: [],
      extra: 0,
      cardsExtra: 0,
      otherDebtsExtra: 0,
      cardsTotal: 0,
      otherDebtsTotal: 0,
      total: 0,
    };
  }
  const extraMoney = moneyFromMajor(extraMonthlyPayment, currency);
  const zero = makeMoney(currency, 0);
  const cardsExtraMoney = cards.length > 0 ? extraMoney : zero;
  const otherDebtsExtraMoney = cards.length === 0 && otherDebts.length > 0 ? extraMoney : zero;
  const cardsTotalMoney = cards.reduce(
    (sum, debt) => addMoney(sum, moneyFromMajor(debt.minimumPayment, currency)),
    cardsExtraMoney,
  );
  const otherDebtsTotalMoney = otherDebts.reduce(
    (sum, debt) => addMoney(sum, moneyFromMajor(debt.minimumPayment, currency)),
    otherDebtsExtraMoney,
  );
  const totalMoney = addMoney(cardsTotalMoney, otherDebtsTotalMoney);
  return {
    cards,
    otherDebts,
    accounts: activePlanDebts,
    extra: moneyToMajor(extraMoney),
    cardsExtra: moneyToMajor(cardsExtraMoney),
    otherDebtsExtra: moneyToMajor(otherDebtsExtraMoney),
    cardsTotal: moneyToMajor(cardsTotalMoney),
    otherDebtsTotal: moneyToMajor(otherDebtsTotalMoney),
    total: moneyToMajor(totalMoney),
  };
}

/**
 * Actual extra paid above minimum payments in a specific month for credit cards
 * (including cards paid off during that month).
 * Posting-month views apply the minimum once per cycle, to the earliest cash first.
 */
export function calculateActualExtraCardPaymentsForMonth(params: {
  month: string;
  debts: readonly { id: string; category: string; minimumPayment: number }[];
  transactions: readonly LedgerTransaction[];
  currencyCode?: string;
  bucketByPostingMonth?: boolean;
}): number {
  const currency = params.currencyCode ?? params.transactions[0]?.amount.currency ?? 'USD';
  getCurrency(currency);
  const eligibleDebts = new Map<string, { minimumPayment: number }>();
  for (const debt of params.debts) {
    if (debt.category !== 'Credit card') continue;
    eligibleDebts.set(debt.id, debt);
  }
  const paymentsByCycle = new Map<string, { minimum: number; before: number; inMonth: number }>();
  for (const tx of params.transactions) {
    if (tx.category !== 'payment' || tx.deletedAt != null || tx.isPending || !tx.accountId) continue;
    const debt = eligibleDebts.get(tx.accountId);
    if (!debt || tx.amount.currency !== currency) continue;
    const cycleMonth = (getTransactionCycleDate(tx) ?? tx.date).slice(0, 7);
    const month = params.bucketByPostingMonth ? tx.date.slice(0, 7) : cycleMonth;
    if (month > params.month || (!params.bucketByPostingMonth && month !== params.month)) continue;
    const key = `${cycleMonth}|${tx.accountId}`;
    const paid = paymentsByCycle.get(key) ?? {
      minimum: moneyFromMajor(Math.max(0, debt.minimumPayment), currency).minorUnits,
      before: 0,
      inMonth: 0,
    };
    if (month < params.month) paid.before += tx.amount.minorUnits;
    else paid.inMonth += tx.amount.minorUnits;
    paymentsByCycle.set(key, paid);
  }
  let extraMinor = 0;
  for (const { minimum, before, inMonth } of paymentsByCycle.values()) {
    extraMinor += Math.max(0, inMonth - Math.max(0, minimum - before));
  }
  return moneyToMajor(makeMoney(currency, extraMinor));
}

export type ExpenseDebtAccountPayment = Readonly<{
  accountId: string;
  name: string;
  category: string;
  minimumPayment: number;
  paidAmount: number;
  extraAmount: number;
  transactions: readonly LedgerTransaction[];
}>;

export type ExpenseDebtPaymentsBreakdown = Readonly<{
  accounts: readonly ExpenseDebtAccountPayment[];
  actualExtra: number;
}>;

/** Groups confirmed monthly debt payments per account and totals credit-card extra above minimums. */
export function summarizeExpenseDebtPayments(params: {
  transactions: readonly LedgerTransaction[];
  debts: readonly { id: string; name?: string; category: string; minimumPayment: number }[];
  currencyCode?: string;
}): ExpenseDebtPaymentsBreakdown {
  const currency = params.currencyCode ?? params.transactions[0]?.amount.currency ?? 'USD';
  getCurrency(currency);
  const debtById = new Map(params.debts.map(debt => [debt.id, debt]));
  const grouped = new Map<string, { paidMinor: number; transactions: LedgerTransaction[] }>();
  for (const tx of params.transactions) {
    if (tx.category !== 'payment' || tx.deletedAt !== null || tx.isPending) continue;
    if (tx.amount.currency !== currency || tx.amount.minorUnits <= 0) continue;
    const key = tx.accountId ?? '__unknown__';
    const entry = grouped.get(key) ?? { paidMinor: 0, transactions: [] };
    entry.paidMinor += tx.amount.minorUnits;
    entry.transactions.push(tx);
    grouped.set(key, entry);
  }
  let actualExtraMinor = 0;
  const accounts: ExpenseDebtAccountPayment[] = [];
  for (const [accountId, entry] of grouped.entries()) {
    const debt = debtById.get(accountId);
    const isCard = debt?.category === 'Credit card';
    const minimumPayment = debt ? Math.max(0, debt.minimumPayment) : 0;
    const minMinor = moneyFromMajor(minimumPayment, currency).minorUnits;
    const extraMinor = isCard && entry.paidMinor > minMinor ? entry.paidMinor - minMinor : 0;
    actualExtraMinor += extraMinor;
    const sortedTxs = [...entry.transactions].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
    );
    accounts.push({
      accountId,
      name: debt?.name?.trim() || 'Account',
      category: debt?.category ?? 'Credit card',
      minimumPayment,
      paidAmount: moneyToMajor(makeMoney(currency, entry.paidMinor)),
      extraAmount: moneyToMajor(makeMoney(currency, extraMinor)),
      transactions: sortedTxs,
    });
  }
  accounts.sort((a, b) => b.paidAmount - a.paidAmount || a.name.localeCompare(b.name));
  return {
    accounts,
    actualExtra: moneyToMajor(makeMoney(currency, actualExtraMinor)),
  };
}

/** Render only categories that have source records; a real zero-dollar bill still counts as present. */
export function buildMonthlyBudgetBreakdown(params: {
  categories: readonly CategoryBudgetBreakdown[];
  hasActiveDebt: boolean;
  hasActiveCards?: boolean;
  hasOtherDebt?: boolean;
  purchases?: { total: number; count: number };
  monthlyIncome: number;
}): CategoryBudgetBreakdown[] {
  const showCards = params.hasActiveCards ?? params.hasActiveDebt;
  const visible = params.categories.filter(item => {
    if (item.categoryKey === 'debt') return showCards;
    if (item.categoryKey === 'other_debt') return params.hasOtherDebt ?? item.count > 0;
    return item.count > 0;
  });
  if (params.purchases && params.purchases.count > 0) visible.push({
    categoryKey: 'purchases', label: 'Recorded expenses', amount: params.purchases.total,
    percentOfIncome: params.monthlyIncome > 0 ? Math.round(params.purchases.total / params.monthlyIncome * 100) : 0,
    count: params.purchases.count,
  });
  return visible;
}

function roundedAmount(value: number, currency: string): number {
  const scale = getCurrency(currency).scale;
  return Math.round(value * 10 ** scale) / 10 ** scale;
}

function percentage(amount: number, income: number): number {
  return income > 0 ? Math.round(amount / income * 100) : 0;
}

export type UnifiedBudgetLoanCommitment = Readonly<{
  id: string;
  category: string;
  balance: number;
  minimumPayment: number;
}>;

/** Cash commitments count debit bills, unified loans, the debt plan, card charges once, and optional single purchases. */
export function calculateMonthlyCashflow(params: {
  monthlyIncome: number;
  recurringBills: readonly RecurringBill[];
  monthlyDebtPlanPayment: number;
  unifiedLoans?: readonly UnifiedBudgetLoanCommitment[];
  /** Minimums represented by explicitly linked mortgage/auto bills, counted once via the bill. */
  pairedDebtMinimums?: number;
  /** Optional confirmed single purchases for the selected month so header totals match breakdown rows. */
  singlePurchasesTotal?: number;
  currencyCode?: string;
}): MonthlyCashflowSummary {
  const { monthlyIncome, recurringBills, monthlyDebtPlanPayment, unifiedLoans = [], singlePurchasesTotal = 0 } = params;
  const currency = params.currencyCode ?? recurringBills[0]?.amount.currency ?? 'USD';
  getCurrency(currency);
  let debit = makeMoney(currency, 0);
  let credit = makeMoney(currency, 0);
  for (const bill of recurringBills) {
    if (!bill.active) continue;
    if (bill.amount.currency !== currency) throw new TypeError('Recurring bill currency does not match budget currency');
    if (bill.paymentMethod === 'debit') debit = addMoney(debit, bill.amount);
    else credit = addMoney(credit, bill.amount);
  }
  for (const loan of unifiedLoans) {
    if (loan.balance <= 0) continue;
    if (loan.category !== 'Mortgage' && loan.category !== 'Auto loan') continue;
    debit = addMoney(debit, moneyFromMajor(Math.max(0, loan.minimumPayment), currency));
  }
  const totalDebitBills = moneyToMajor(debit);
  const totalCreditBills = moneyToMajor(credit);
  const totalDebtPlanPayment = roundedAmount(Math.max(0, monthlyDebtPlanPayment - (params.pairedDebtMinimums ?? 0)), currency);
  const singlePurchases = roundedAmount(Math.max(0, singlePurchasesTotal), currency);
  const totalIncome = roundedAmount(monthlyIncome, currency);
  const totalCommitments = roundedAmount(totalDebitBills + totalCreditBills + totalDebtPlanPayment + singlePurchases, currency);
  const remainingFreeCashflow = roundedAmount(totalIncome - totalCommitments, currency);
  return {
    totalIncome,
    totalDebitBills,
    totalCreditBills,
    totalDebtPlanPayment,
    totalCommitments,
    remainingFreeCashflow,
    debtPaymentPercent: percentage(totalDebtPlanPayment, totalIncome),
    debitBillsPercent: percentage(totalDebitBills, totalIncome),
    freeCashPercent: totalIncome > 0 ? Math.max(0, Math.min(100, Math.round(remainingFreeCashflow / totalIncome * 100))) : 0,
    isDeficit: remainingFreeCashflow < 0,
  };
}

const BASE_BILL_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  housing: 'Home',
  utilities: 'Utilities',
  subscription: 'Subscriptions',
  insurance: 'Insurance',
  other_bill: 'Other Bills',
};

export function resolveRecurringBillBudgetCategory(
  bill: Pick<RecurringBill, 'id' | 'category'>,
  customCategoryLabelsByBillId?: Readonly<Record<string, string>>,
): { categoryKey: string; label: string } {
  const customLabel = bill.category === 'other_bill'
    ? customCategoryLabelsByBillId?.[bill.id]?.trim()
    : undefined;
  const rawKey = customLabel ? customLabel.toLocaleLowerCase() : '';
  const customKey = rawKey === 'auto' || rawKey === 'transportation' ? 'transportation' : rawKey;
  if (customKey) {
    return {
      categoryKey: `custom:${customKey}`,
      label: customKey === 'transportation' ? 'Auto' : customLabel!,
    };
  }
  const key = BASE_BILL_CATEGORY_LABELS[bill.category] ? bill.category : 'other_bill';
  return { categoryKey: key, label: BASE_BILL_CATEGORY_LABELS[key] };
}

export function getHousingBillBudgetSubtype(
  bill: Pick<RecurringBill, 'category' | 'name'>,
  savedLabel?: string,
): 'HOA' | 'Rent' | undefined {
  if (bill.category !== 'housing') return undefined;
  if (savedLabel === 'HOA' || savedLabel === 'Rent') return savedLabel;
  // Older housing bills have no subtype setting. Recognize only an explicit name prefix for display.
  if (/^HOA(?=$|[\s:·–—-])/i.test(bill.name.trim())) return 'HOA';
  if (/^Rent(?=$|[\s:·–—-])/i.test(bill.name.trim())) return 'Rent';
  return undefined;
}

export function formatBudgetSubtypeLabel(subtype: string | undefined, name: string): string {
  if (!subtype) return name;
  const normalizedName = name.trim().toLowerCase();
  const prefix = subtype.toLowerCase();
  return normalizedName.startsWith(prefix) && /^(?:$|[\s:·–—-])/.test(normalizedName.slice(prefix.length))
    ? name
    : `${subtype} · ${name}`;
}

/** Group active recurring bills, unified loans, and the debt plan by budget category. */
export function calculateCategoryBreakdown(params: {
  recurringBills: readonly RecurringBill[];
  unifiedLoans?: readonly UnifiedBudgetLoanCommitment[];
  customCategoryLabelsByBillId?: Readonly<Record<string, string>>;
  monthlyIncome: number;
  monthlyDebtPlanPayment: number;
  pairedDebtMinimums?: number;
  debtAccountCount?: number;
  otherDebtPlanPayment?: number;
  otherDebtAccountCount?: number;
  currencyCode?: string;
}): CategoryBudgetBreakdown[] {
  const { recurringBills, unifiedLoans = [], monthlyIncome, monthlyDebtPlanPayment } = params;
  const currency = params.currencyCode ?? recurringBills[0]?.amount.currency ?? 'USD';
  getCurrency(currency);
  const categoryTotals: Record<string, { label: string; total: ReturnType<typeof makeMoney>; count: number }> = {
    housing: { label: 'Home', total: makeMoney(currency, 0), count: 0 },
    utilities: { label: 'Utilities', total: makeMoney(currency, 0), count: 0 },
    subscription: { label: 'Subscriptions', total: makeMoney(currency, 0), count: 0 },
    insurance: { label: 'Insurance', total: makeMoney(currency, 0), count: 0 },
    other_bill: { label: 'Other Bills', total: makeMoney(currency, 0), count: 0 },
  };
  const customTotals: Record<string, { label: string; total: ReturnType<typeof makeMoney>; count: number }> = {};
  for (const bill of recurringBills) {
    if (!bill.active) continue;
    if (bill.amount.currency !== currency) throw new TypeError('Recurring bill currency does not match budget currency');
    const resolved = resolveRecurringBillBudgetCategory(bill, params.customCategoryLabelsByBillId);
    const cat = resolved.categoryKey.startsWith('custom:')
      ? (customTotals[resolved.categoryKey.slice('custom:'.length)] ??= { label: resolved.label, total: makeMoney(currency, 0), count: 0 })
      : (categoryTotals[resolved.categoryKey] ?? categoryTotals.other_bill);
    cat.total = addMoney(cat.total, bill.amount);
    cat.count += 1;
  }
  for (const loan of unifiedLoans) {
    if (loan.balance <= 0) continue;
    if (loan.category === 'Mortgage') {
      categoryTotals.housing.total = addMoney(categoryTotals.housing.total, moneyFromMajor(Math.max(0, loan.minimumPayment), currency));
      categoryTotals.housing.count += 1;
    } else if (loan.category === 'Auto loan') {
      const transport = (customTotals.transportation ??= { label: 'Auto', total: makeMoney(currency, 0), count: 0 });
      transport.total = addMoney(transport.total, moneyFromMajor(Math.max(0, loan.minimumPayment), currency));
      transport.count += 1;
    }
  }
  const income = roundedAmount(monthlyIncome, currency);
  const debt = roundedAmount(Math.max(0, monthlyDebtPlanPayment - (params.pairedDebtMinimums ?? 0)), currency);
  const otherDebtAmount = roundedAmount(Math.max(0, params.otherDebtPlanPayment ?? 0), currency);
  const otherDebtRow: CategoryBudgetBreakdown[] = params.otherDebtAccountCount !== undefined || params.otherDebtPlanPayment !== undefined
    ? [{
        categoryKey: 'other_debt',
        label: 'Other debt',
        amount: otherDebtAmount,
        percentOfIncome: percentage(otherDebtAmount, income),
        count: params.otherDebtAccountCount ?? 0,
      }]
    : [];
  return [
    { categoryKey: 'debt', label: 'Cards', amount: debt, percentOfIncome: percentage(debt, income), count: params.debtAccountCount ?? 1 },
    ...otherDebtRow,
    ...Object.entries(categoryTotals).map(([key, data]) => {
      const amount = moneyToMajor(data.total);
      return { categoryKey: key, label: data.label, amount, percentOfIncome: percentage(amount, income), count: data.count };
    }),
    ...Object.entries(customTotals).map(([key, data]) => {
      const amount = moneyToMajor(data.total);
      return { categoryKey: `custom:${key}`, label: data.label, amount, percentOfIncome: percentage(amount, income), count: data.count };
    }),
  ];
}

/** Confirmed standalone purchases are recorded spending, separate from commitments. */
export function summarizeSinglePurchases(transactions: readonly LedgerTransaction[], month: string, currency: string) {
  const items = transactions.filter(tx => (tx.category === 'purchase' || tx.category === 'debit_spending') && tx.date.slice(0, 7) === month &&
    tx.deletedAt === null && !tx.isPending && tx.source !== 'recurring_bill' &&
    extractBillIdFromTxId(tx.id) === null && extractBillIdsFromMemo(tx.memo).size === 0);
  let total = makeMoney(currency, 0);
  for (const tx of items) {
    if (tx.amount.currency !== currency) throw new TypeError('Transaction currency does not match budget currency');
    total = addMoney(total, tx.amount);
  }
  return { items, total: moneyToMajor(total) };
}

export type ExpenseDebtInput = Pick<DebtItem, 'id' | 'category' | 'balance' | 'minimumPayment' | 'dueDay'> & Partial<DebtItem>;

export type ExpenseCategoryBreakdown = Readonly<{
  categoryKey: string;
  label: string;
  amount: number;
  count: number;
  paymentCount: number;
  billCount: number;
  chargeCount: number;
  subtitle: string;
  items: readonly LedgerTransaction[];
}>;

export type PaidEarlyExpenseEntry = Readonly<{
  categoryKey: string;
  label: string;
  tx: LedgerTransaction;
}>;

export type MonthlyExpenseSummary = Readonly<{
  cashOutflow: number;
  totalDebtPayments: number;
  others: number;
  unpaidCharges: number;
  netBalanceChange: number;
  cashBreakdown: readonly { categoryKey: string; label: string; amount: number }[];
  categories: readonly ExpenseCategoryBreakdown[];
  transactions: readonly LedgerTransaction[];
  paidEarlyForMonth: readonly PaidEarlyExpenseEntry[];
  paidEarlyOutflow: number;
}>;

type ExpenseEntryKind = 'payment' | 'bill' | 'charge';

const EXPENSE_CATEGORY_ORDER: Readonly<Record<string, number>> = {
  debt: 0,
  other_debt: 1,
  housing: 2,
  charges: 3,
  'custom:transportation': 4,
  utilities: 5,
  insurance: 6,
  subscription: 7,
  other_bill: 8,
};

/**
 * Summarize confirmed, undeleted actual payments, recurring bill settlements, and standalone charges
 * for a selected month without double-counting linked Mortgage/Auto obligations or repeated tags.
 */
export function summarizeMonthlyExpenses(params: {
  month: string;
  currencyCode: string;
  transactions: readonly LedgerTransaction[];
  bucketByCycleMonth?: boolean;
  debts?: readonly ExpenseDebtInput[];
  recurringBills?: readonly RecurringBill[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  customCategoryLabelsByBillId?: Readonly<Record<string, string>>;
  archivedPaidOffDebtIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
}): MonthlyExpenseSummary {
  const {
    month,
    currencyCode,
    transactions,
    debts = [],
    recurringBills = [],
    loanBillPairingByDebtId = {},
    customCategoryLabelsByBillId,
    archivedPaidOffDebtIds = [],
    historicalBillIdsByDebtId = {},
  } = params;
  getCurrency(currencyCode);

  const normalizedDebts: DebtItem[] = debts.map(debt => ({
    id: debt.id,
    name: debt.name ?? '',
    category: debt.category,
    balance: debt.balance,
    originalBalance: debt.originalBalance ?? null,
    apr: debt.apr ?? 0,
    minimumPayment: debt.minimumPayment,
    dueDay: debt.dueDay,
    creditLimit: debt.creditLimit ?? null,
    annualFeeAmount: debt.annualFeeAmount,
    annualFeeNextDueDate: debt.annualFeeNextDueDate,
    createdAt: debt.createdAt ?? '1970-01-01T00:00:00Z',
    updatedAt: debt.updatedAt ?? '1970-01-01T00:00:00Z',
    serverVersion: debt.serverVersion,
  }));

  const debtById = new Map(normalizedDebts.map(debt => [debt.id, debt]));
  const billById = new Map(recurringBills.map(bill => [bill.id, bill]));
  const runtime = unifiedLoanRuntime({
    debts: normalizedDebts,
    bills: recurringBills,
    pairings: loanBillPairingByDebtId,
    archived: archivedPaidOffDebtIds,
    currency: currencyCode,
  });

  const linkedDebtIdByBillId = new Map<string, string>();
  for (const [debtId, aliasIds] of Object.entries(runtime.aliases)) {
    for (const billId of aliasIds) linkedDebtIdByBillId.set(billId, debtId);
  }
  const historicalUses = new Map<string, number>();
  for (const aliasIds of Object.values(historicalBillIdsByDebtId)) {
    for (const billId of aliasIds) historicalUses.set(billId, (historicalUses.get(billId) ?? 0) + 1);
  }
  for (const [debtId, aliasIds] of Object.entries(historicalBillIdsByDebtId)) {
    for (const billId of aliasIds) {
      if (historicalUses.get(billId) === 1 && !linkedDebtIdByBillId.has(billId)) {
        linkedDebtIdByBillId.set(billId, debtId);
      }
    }
  }
  const invalidBillIds = new Set(runtime.audit.invalidLinks.map(item => item.billId).filter((id): id is string => Boolean(id)));
  for (const [billId, debtId] of Object.entries(linkedDebtByBillId(loanBillPairingByDebtId))) {
    if (!invalidBillIds.has(billId) && !linkedDebtIdByBillId.has(billId)) {
      linkedDebtIdByBillId.set(billId, debtId);
    }
  }

  const isEligibleExpenseTx = (tx: LedgerTransaction) => {
    if (tx.deletedAt !== null || tx.isPending) return false;
    if (tx.amount.currency !== currencyCode || tx.amount.minorUnits <= 0) return false;
    if (tx.source === 'reconciliation') return false;
    if (
      tx.category === 'refund' ||
      tx.category === 'credit_adjustment' ||
      tx.category === 'balance_adjustment' ||
      tx.category === 'interest_adjustment' ||
      tx.category === 'transfer' ||
      tx.category === 'cash_deposit' ||
      tx.category === 'cash_withdrawal' ||
      tx.category === 'goal_contribution' ||
      tx.category === 'goal_withdrawal'
    ) {
      return false;
    }
    return true;
  };

  const eligibleTransactions = transactions.filter(
    tx => isEligibleExpenseTx(tx) && (params.bucketByCycleMonth ? (getTransactionCycleDate(tx) ?? tx.date) : tx.date).slice(0, 7) === month,
  );
  const paidEarlyCandidates = params.bucketByCycleMonth ? [] : transactions.filter(
    tx =>
      isEligibleExpenseTx(tx) &&
      tx.date.slice(0, 7) < month &&
      getTransactionCycleDate(tx)?.slice(0, 7) === month,
  );

  // An old linked bill can mirror a loan payment. Match by amount and actual date
  // within its due cycle so separate installments in the cycle remain counted.
  const loanPaymentKey = (debtId: string, tx: LedgerTransaction) =>
    JSON.stringify([debtId, (getTransactionCycleDate(tx) ?? tx.date).slice(0, 7), tx.date, tx.amount.minorUnits]);

  const classifyTransactions = (
    sourceTransactions: readonly LedgerTransaction[],
    onClassified: (categoryKey: string, label: string, kind: ExpenseEntryKind, tx: LedgerTransaction) => void,
  ) => {
    const loanPayments = new Map<string, number>();
    const indexedPaymentIds = new Set<string>();
    for (const tx of sourceTransactions) {
      if (tx.category !== 'payment' || !tx.accountId || indexedPaymentIds.has(tx.id)) continue;
      const debt = debtById.get(tx.accountId);
      if (!debt || (debt.category !== 'Mortgage' && debt.category !== 'Auto loan')) continue;
      indexedPaymentIds.add(tx.id);
      const key = loanPaymentKey(debt.id, tx);
      loanPayments.set(key, (loanPayments.get(key) ?? 0) + 1);
    }

    const seenTxIds = new Set<string>();
    for (const tx of sourceTransactions) {
      if (seenTxIds.has(tx.id)) continue;

      // 1. Confirmed debt payments route by account category (Mortgage -> Home, Auto -> Auto, Credit card -> Cards, others -> Other debt).
      if (tx.category === 'payment' && tx.accountId !== null) {
        seenTxIds.add(tx.id);
        const debt = debtById.get(tx.accountId);
        if (debt?.category === 'Mortgage') {
          onClassified('housing', 'Home', 'payment', tx);
        } else if (debt?.category === 'Auto loan') {
          onClassified('custom:transportation', 'Auto', 'payment', tx);
        } else if (debt && debt.category !== 'Credit card') {
          onClassified('other_debt', 'Other debt', 'payment', tx);
        } else {
          onClassified('debt', 'Cards', 'payment', tx);
        }
        continue;
      }

      // 2. Recurring bill settlements resolved strictly by stored bill IDs and validated loan pairings.
      const txBillIdFromId = extractBillIdFromTxId(tx.id);
      const memoBillIds = extractBillIdsFromMemo(tx.memo);
      const candidateBillIds: string[] = [];
      if (txBillIdFromId) candidateBillIds.push(txBillIdFromId);
      for (const memoId of memoBillIds) {
        if (memoId !== txBillIdFromId) candidateBillIds.push(memoId);
      }

      const linkedBillId = candidateBillIds.find(id => linkedDebtIdByBillId.has(id));
      if (linkedBillId) {
        const linkedDebtId = linkedDebtIdByBillId.get(linkedBillId)!;
        const linkedDebt = debtById.get(linkedDebtId);
        const loanCat = linkedDebt ? unifiedLoanBudgetCategory(linkedDebt.category) : null;
        if (loanCat) {
          const key = loanPaymentKey(linkedDebtId, tx);
          const duplicateCount = loanPayments.get(key) ?? 0;
          if (duplicateCount > 0) {
            loanPayments.set(key, duplicateCount - 1);
            seenTxIds.add(tx.id);
            continue;
          }
          seenTxIds.add(tx.id);
          onClassified(
            loanCat,
            loanCat === 'housing' ? 'Home' : 'Auto',
            'payment',
            tx,
          );
          continue;
        }
      }

      const matchedBill = candidateBillIds.map(id => billById.get(id)).find((bill): bill is RecurringBill => {
        if (!bill) return false;
        if (bill.paymentMethod === 'credit') {
          return tx.category !== 'payment' && (tx.accountId === bill.creditAccountId || (tx.category === 'debit_bill' && tx.accountId === null));
        }
        return tx.accountId === null
          ? (tx.category === 'debit_bill' || tx.category === 'payment')
          : tx.category !== 'payment';
      });

      // Automatic credit posts record a charge. An explicit recorded bill payment
      // or a historical linked settlement counts as a paid expense.
      if (tx.source === 'recurring_bill' && tx.accountId !== null &&
        tx.memo?.startsWith('Auto-recorded recurring bill (Charged to credit card)')) {
        seenTxIds.add(tx.id);
        onClassified('charges', 'Charges', 'charge', tx);
        continue;
      }

      if (matchedBill) {
        const resolved = resolveRecurringBillBudgetCategory(matchedBill, customCategoryLabelsByBillId);
        seenTxIds.add(tx.id);
        onClassified(resolved.categoryKey, resolved.label, 'bill', tx);
        continue;
      }

      if (tx.category === 'debit_bill' || tx.source === 'recurring_bill') {
        seenTxIds.add(tx.id);
        if (tx.category === 'subscription') {
          onClassified('subscription', 'Subscriptions', 'bill', tx);
        } else if (tx.category === 'utilities') {
          onClassified('utilities', 'Utilities', 'bill', tx);
        } else {
          onClassified('other_bill', 'Other Bills', 'bill', tx);
        }
        continue;
      }

      // 3. Standalone charges (interest, fees, annual fees, standalone purchases/debit spending/non-bill charges).
      if (
        tx.category === 'purchase' ||
        tx.category === 'debit_spending' ||
        tx.category === 'subscription' ||
        tx.category === 'utilities' ||
        tx.category === 'interest' ||
        tx.category === 'fee' ||
        tx.category === 'annual_fee'
      ) {
        const tag = resolveTransactionPurchaseTag(tx, debtById);
        seenTxIds.add(tx.id);
        if (tag) onClassified(purchaseTagToCategoryKey(tag), formatPurchaseTagLabel(tag), tx.accountId === null ? 'bill' : 'charge', tx);
        else if (tx.accountId === null) onClassified('other_spending', 'Other spending', 'bill', tx);
        else onClassified('charges', 'Charges', 'charge', tx);
      }
    }
  };

  const includedTransactions: LedgerTransaction[] = [];
  let totalDebtPayments = makeMoney(currencyCode, 0);
  let others = makeMoney(currencyCode, 0);
  let unpaidCharges = makeMoney(currencyCode, 0);
  const cashByCategory = new Map<string, { label: string; amount: LedgerTransaction['amount'] }>();
  const buckets = new Map<string, {
    categoryKey: string;
    label: string;
    total: ReturnType<typeof makeMoney>;
    paymentCount: number;
    billCount: number;
    chargeCount: number;
    transactions: LedgerTransaction[];
  }>();

  const recordTransaction = (categoryKey: string, label: string, kind: ExpenseEntryKind, tx: LedgerTransaction) => {
    includedTransactions.push(tx);
    if (kind === 'charge') {
      unpaidCharges = addMoney(unpaidCharges, tx.amount);
    } else {
      if (kind === 'payment') totalDebtPayments = addMoney(totalDebtPayments, tx.amount);
      else others = addMoney(others, tx.amount);
      const prior = cashByCategory.get(categoryKey);
      cashByCategory.set(categoryKey, { label, amount: prior ? addMoney(prior.amount, tx.amount) : tx.amount });
    }
    let bucket = buckets.get(categoryKey);
    if (!bucket) {
      bucket = {
        categoryKey,
        label,
        total: makeMoney(currencyCode, 0),
        paymentCount: 0,
        billCount: 0,
        chargeCount: 0,
        transactions: [],
      };
      buckets.set(categoryKey, bucket);
    }
    bucket.total = addMoney(bucket.total, tx.amount);
    if (kind === 'payment') bucket.paymentCount += 1;
    else if (kind === 'bill') bucket.billCount += 1;
    else bucket.chargeCount += 1;
    bucket.transactions.push(tx);
  };

  classifyTransactions(eligibleTransactions, recordTransaction);

  const paidEarlyForMonth: PaidEarlyExpenseEntry[] = [];
  classifyTransactions(paidEarlyCandidates, (categoryKey, label, kind, tx) => {
    if (kind === 'payment' || kind === 'bill') {
      paidEarlyForMonth.push({ categoryKey, label, tx });
    }
  });
  paidEarlyForMonth.sort((a, b) =>
    (getTransactionCycleDate(a.tx) ?? '').localeCompare(getTransactionCycleDate(b.tx) ?? '') ||
    b.tx.date.localeCompare(a.tx.date) ||
    b.tx.createdAt.localeCompare(a.tx.createdAt) ||
    a.tx.id.localeCompare(b.tx.id),
  );

  const categories: ExpenseCategoryBreakdown[] = [...buckets.values()]
    .map(bucket => {
      const sortedTxs = [...bucket.transactions].sort((a, b) =>
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
      );
      const count = sortedTxs.length;
      const unit = bucket.billCount === 0 ? 'payment' : bucket.paymentCount === 0 ? 'bill' : 'item';
      return {
        categoryKey: bucket.categoryKey,
        label: bucket.label,
        amount: moneyToMajor(bucket.total),
        count,
        paymentCount: bucket.paymentCount,
        billCount: bucket.billCount,
        chargeCount: bucket.chargeCount,
        subtitle: bucket.chargeCount > 0 ? 'Purchases, interest & fees' : `${count} ${unit}${count === 1 ? '' : 's'}`,
        items: sortedTxs,
      };
    })
    .sort((a, b) =>
      b.amount - a.amount ||
      (EXPENSE_CATEGORY_ORDER[a.categoryKey] ?? 99) - (EXPENSE_CATEGORY_ORDER[b.categoryKey] ?? 99) ||
      a.label.localeCompare(b.label),
    );

  const sortedIncluded = [...includedTransactions].sort((a, b) =>
    b.date.localeCompare(a.date) ||
    b.createdAt.localeCompare(a.createdAt) ||
    a.id.localeCompare(b.id),
  );

  return {
    cashOutflow: moneyToMajor(addMoney(totalDebtPayments, others)),
    totalDebtPayments: moneyToMajor(totalDebtPayments),
    others: moneyToMajor(others),
    unpaidCharges: moneyToMajor(unpaidCharges),
    netBalanceChange: moneyToMajor(addMoney(unpaidCharges, makeMoney(currencyCode, -totalDebtPayments.minorUnits))),
    cashBreakdown: [...cashByCategory].map(([categoryKey, entry]) => ({
      categoryKey, label: entry.label, amount: moneyToMajor(entry.amount),
    })).sort((a, b) => b.amount - a.amount),
    categories,
    transactions: sortedIncluded,
    paidEarlyForMonth,
    paidEarlyOutflow: params.bucketByCycleMonth
      ? moneyToMajor(makeMoney(currencyCode, transactions.filter(tx => isEligibleExpenseTx(tx) && tx.date.slice(0, 7) === month && (getTransactionCycleDate(tx) ?? tx.date).slice(0, 7) > month).reduce((sum, tx) => sum + tx.amount.minorUnits, 0)))
      : moneyToMajor(makeMoney(currencyCode, paidEarlyForMonth.reduce((sum, entry) => sum + entry.tx.amount.minorUnits, 0))),
  };
}

export type AnnualCardFeeReserveSummary = Readonly<{
  totalAnnualFees: number;
  monthlySinkingReserve: number;
  cardCount: number;
}>;

/** Monthly sinking-fund reserve for recurring annual credit card fees. */
export function summarizeAnnualCardFeesMonthly(
  debts: readonly { category?: string; annualFeeAmount?: number | null }[],
  currencyCode = 'USD',
): AnnualCardFeeReserveSummary {
  const scale = getCurrency(currencyCode).scale;
  const factor = 10 ** scale;
  const roundToCurrency = (value: number) => Math.round((value + Number.EPSILON) * factor) / factor;
  let totalAnnualFees = 0;
  let cardCount = 0;
  for (const debt of debts) {
    if (debt.category !== 'Credit card') continue;
    const fee = debt.annualFeeAmount;
    if (fee != null && Number.isFinite(fee) && fee > 0) {
      totalAnnualFees += fee;
      cardCount += 1;
    }
  }
  const roundedAnnual = roundToCurrency(totalAnnualFees);
  return {
    totalAnnualFees: roundedAnnual,
    monthlySinkingReserve: cardCount > 0 ? roundToCurrency(roundedAnnual / 12) : 0,
    cardCount,
  };
}

export type SupportedBillFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual';
export type BillFrequency = SupportedBillFrequency | (string & {});

export function nextIrregularBillSchedules(
  previousSchedules: Readonly<Record<string, IrregularBillSchedule>>,
  billId: string,
  frequency: IrregularBillSchedule['frequency'],
  nextDueDate?: string,
): { schedules: Record<string, IrregularBillSchedule>; changed: boolean } {
  const schedules = { ...previousSchedules };
  const previous = previousSchedules[billId];
  if (frequency === 'monthly') {
    if (!previous) return { schedules, changed: false };
    delete schedules[billId];
  } else {
    const nextSchedule: IrregularBillSchedule = { frequency };
    if (nextDueDate) nextSchedule.nextDueDate = nextDueDate as IrregularBillSchedule['nextDueDate'];
    if (previous?.frequency === nextSchedule.frequency && previous.nextDueDate === nextSchedule.nextDueDate) {
      return { schedules, changed: false };
    }
    schedules[billId] = nextSchedule;
  }
  return { schedules, changed: true };
}

export const SUPPORTED_BILL_FREQUENCIES: readonly Readonly<{ value: SupportedBillFrequency; label: string }>[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: '3 mo' },
  { value: 'semiannual', label: '6 mo' },
  { value: 'annual', label: 'Yearly' },
];

export function isSupportedBillFrequency(value: string | null | undefined): value is SupportedBillFrequency {
  return value === 'monthly' || value === 'quarterly' || value === 'semiannual' || value === 'annual';
}

export function formatBillFrequencyLabel(frequency: string | null | undefined): string {
  if (!frequency) return 'Monthly';
  const match = SUPPORTED_BILL_FREQUENCIES.find(item => item.value === frequency);
  if (match) return match.label;
  return frequency
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, char => char.toUpperCase());
}

export function irregularMonthlyFactor(frequency: SupportedBillFrequency): number {
  const periods: Record<SupportedBillFrequency, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
  if (!(frequency in periods)) throw new RangeError('Invalid bill frequency');
  return 1 / periods[frequency];
}

export function calculateBillMonthlyReserve(amount: Money, frequency: BillFrequency): Money {
  const periods: Record<SupportedBillFrequency, bigint> = { monthly: 1n, quarterly: 3n, semiannual: 6n, annual: 12n };
  if (frequency === 'biweekly') return multiplyMoneyRatio(amount, 26n, 12n);
  if (!isSupportedBillFrequency(frequency)) throw new RangeError('Invalid bill frequency');
  return multiplyMoneyRatio(amount, 1n, periods[frequency]);
}

/** Reserve helper that preserves unsupported legacy cadences without throwing. */
export function calculateBillMonthlyReserveSafe(amount: Money, frequency: string | null | undefined): Money {
  if (isSupportedBillFrequency(frequency) || frequency === 'biweekly') {
    return calculateBillMonthlyReserve(amount, frequency);
  }
  return amount;
}

export function calculateSafeExtraToday(params: {
  remainingMonthlyCashflow: number;
  unsettled14dObligations: number;
  variableCapOverage?: number;
  goalContributions?: number;
  currencyCode: string;
}): { safeExtraAmount: number; status: 'surplus' | 'tight' | 'deficit' } {
  const values = [
    params.remainingMonthlyCashflow,
    params.unsettled14dObligations,
    params.variableCapOverage ?? 0,
    params.goalContributions ?? 0,
  ];
  if (values.some(value => !Number.isFinite(value)) || values[1] < 0 || values[2] < 0 || values[3] < 0) {
    throw new RangeError('Invalid cashflow values');
  }
  const net = addMoney(
    addMoney(
      addMoney(moneyFromMajor(values[0], params.currencyCode), moneyFromMajor(-values[1], params.currencyCode)),
      moneyFromMajor(-values[2], params.currencyCode),
    ),
    moneyFromMajor(-values[3], params.currencyCode),
  ).minorUnits;
  return { safeExtraAmount: moneyToMajor(makeMoney(params.currencyCode, Math.max(0, net))), status: net > 0 ? 'surplus' : net === 0 ? 'tight' : 'deficit' };
}

export type VariableCategoryRolloverInput = boolean | Readonly<{ enabled: boolean; startMonth?: string }>;

export type CategoryRolloverSummary = Readonly<{
  categoryKey: string;
  baseCap: number;
  carryover: number;
  effectiveCap: number;
  rolloverEnabled: boolean;
  startMonth: string;
}>;

function addMonths(month: string, delta: number): string {
  const [yStr, mStr] = month.split('-');
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + delta;
  const year = Math.floor(total / 12);
  const mon = (total % 12 + 12) % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(mon).padStart(2, '0')}`;
}

export function resolveCategoryRolloverSetting(
  raw: VariableCategoryRolloverInput | undefined,
): { enabled: boolean; startMonth?: string } {
  if (raw === true) return { enabled: true };
  if (!raw || typeof raw !== 'object') return { enabled: false };
  return {
    enabled: raw.enabled === true,
    startMonth: typeof raw.startMonth === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.startMonth) ? raw.startMonth : undefined,
  };
}

/** Update one limit and its rollover without changing any other category. */
export function updateMonthlySpendingLimit(params: {
  categoryKey: string;
  amount: number;
  rolloverEnabled: boolean;
  month: string;
  variableCategoryCaps?: Readonly<Record<string, number>>;
  variableCategoryRollovers?: Readonly<Record<string, VariableCategoryRolloverInput>>;
}): {
  variableCategoryCaps: Record<string, number>;
  variableCategoryRollovers: Record<string, VariableCategoryRolloverInput>;
} {
  const { categoryKey, amount, rolloverEnabled, month } = params;
  const variableCategoryCaps = { ...params.variableCategoryCaps };
  const variableCategoryRollovers = { ...params.variableCategoryRollovers };
  if (amount === 0) delete variableCategoryCaps[categoryKey];
  else variableCategoryCaps[categoryKey] = amount;
  if (amount === 0 || !rolloverEnabled) {
    delete variableCategoryRollovers[categoryKey];
  } else {
    const { startMonth } = resolveCategoryRolloverSetting(variableCategoryRollovers[categoryKey]);
    variableCategoryRollovers[categoryKey] = { enabled: true, startMonth: startMonth ?? month };
  }
  return { variableCategoryCaps, variableCategoryRollovers };
}

/**
 * Deterministic month-to-month carryover for opted-in variable spending caps.
 * Unused positive cap balance rolls forward from startMonth; overspends floor carryover at 0.
 */
export function calculateMonthlyCategoryRollovers(params: {
  targetMonth: string;
  variableCategoryCaps?: Readonly<Record<string, number>>;
  variableCategoryRollovers?: Readonly<Record<string, VariableCategoryRolloverInput>>;
  transactions: readonly LedgerTransaction[];
  debts?: readonly ExpenseDebtInput[];
  recurringBills?: readonly RecurringBill[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  customCategoryLabelsByBillId?: Readonly<Record<string, string>>;
  archivedPaidOffDebtIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  currencyCode: string;
}): Record<string, CategoryRolloverSummary> {
  const { targetMonth, variableCategoryCaps = {}, variableCategoryRollovers = {}, currencyCode } = params;
  getCurrency(currencyCode);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) return {};

  const txsByMonth = new Map<string, LedgerTransaction[]>();
  let fallbackStartMonth = targetMonth;
  for (const tx of params.transactions) {
    if (tx.deletedAt !== null) continue;
    const txMonth = tx.date.slice(0, 7);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(txMonth)) {
      const bucket = txsByMonth.get(txMonth);
      if (bucket) bucket.push(tx);
      else txsByMonth.set(txMonth, [tx]);
      if (!tx.isPending && tx.source !== 'reconciliation' && txMonth >= '1900-01' && txMonth <= targetMonth && txMonth < fallbackStartMonth) {
        fallbackStartMonth = txMonth;
      }
    }
  }

  const activeConfigs: { categoryKey: string; baseCap: number; startMonth: string }[] = [];
  const result: Record<string, CategoryRolloverSummary> = {};

  for (const [categoryKey, rawCap] of Object.entries(variableCategoryCaps)) {
    if (!Number.isFinite(rawCap) || rawCap <= 0) continue;
    const baseCap = roundedAmount(rawCap, currencyCode);
    const resolved = resolveCategoryRolloverSetting(variableCategoryRollovers[categoryKey]);
    if (!resolved.enabled) {
      result[categoryKey] = {
        categoryKey,
        baseCap,
        carryover: 0,
        effectiveCap: baseCap,
        rolloverEnabled: false,
        startMonth: resolved.startMonth ?? targetMonth,
      };
      continue;
    }
    const rawStart = resolved.startMonth ?? fallbackStartMonth;
    const startMonth = rawStart < '1900-01' ? '1900-01' : rawStart;
    activeConfigs.push({ categoryKey, baseCap, startMonth });
    result[categoryKey] = {
      categoryKey,
      baseCap,
      carryover: 0,
      effectiveCap: baseCap,
      rolloverEnabled: true,
      startMonth,
    };
  }

  if (activeConfigs.length === 0) return result;

  const earliestStart = activeConfigs.reduce(
    (min, cfg) => (cfg.startMonth < min ? cfg.startMonth : min),
    targetMonth,
  );
  if (earliestStart >= targetMonth) return result;

  const carryByKey = new Map<string, number>();
  for (const cfg of activeConfigs) carryByKey.set(cfg.categoryKey, 0);

  let cursor = earliestStart;
  while (cursor < targetMonth) {
    const monthTxs = txsByMonth.get(cursor) ?? [];
    const spentByKey = monthTxs.length === 0
      ? new Map<string, number>()
      : new Map(
          summarizeMonthlyExpenses({
            month: cursor,
            currencyCode,
            transactions: monthTxs,
            debts: params.debts,
            recurringBills: params.recurringBills,
            loanBillPairingByDebtId: params.loanBillPairingByDebtId,
            customCategoryLabelsByBillId: params.customCategoryLabelsByBillId,
            archivedPaidOffDebtIds: params.archivedPaidOffDebtIds,
            historicalBillIdsByDebtId: params.historicalBillIdsByDebtId,
          }).categories.map(item => [item.categoryKey, item.amount]),
        );
    for (const cfg of activeConfigs) {
      if (cursor < cfg.startMonth) continue;
      const priorCarry = carryByKey.get(cfg.categoryKey) ?? 0;
      const spent = spentByKey.get(cfg.categoryKey) ?? 0;
      const nextCarry = roundedAmount(Math.max(0, priorCarry + cfg.baseCap - spent), currencyCode);
      carryByKey.set(cfg.categoryKey, nextCarry);
    }
    cursor = addMonths(cursor, 1);
  }

  for (const cfg of activeConfigs) {
    const carryover = carryByKey.get(cfg.categoryKey) ?? 0;
    result[cfg.categoryKey] = {
      categoryKey: cfg.categoryKey,
      baseCap: cfg.baseCap,
      carryover,
      effectiveCap: roundedAmount(cfg.baseCap + carryover, currencyCode),
      rolloverEnabled: true,
      startMonth: cfg.startMonth,
    };
  }
  return result;
}

export type SafeToSpendSummary = Readonly<{
  income: number;
  billsAndDebt: number;
  incrementalCaps: number;
  goalContributions: number;
  capOverage: number;
  safeToSpend: number;
  status: 'surplus' | 'tight' | 'deficit';
}>;

export function resolveSafeToSpendDisplay(summary: SafeToSpendSummary, incomeConfigured: boolean, currencyCode: string): {
  safeToSpend: number; netSigned: number; shortfallAmount: number;
  status: 'surplus' | 'tight' | 'shortfall' | 'unavailable'; bufferPercent: number | null;
} {
  if (!incomeConfigured) return { safeToSpend: 0, netSigned: 0, shortfallAmount: 0, status: 'unavailable', bufferPercent: null };
  const income = moneyFromMajor(summary.income, currencyCode).minorUnits;
  const net = income - [summary.billsAndDebt, summary.incrementalCaps, summary.goalContributions, summary.capOverage]
    .reduce((sum, amount) => sum + moneyFromMajor(amount, currencyCode).minorUnits, 0);
  const major = (minor: number) => moneyToMajor(makeMoney(currencyCode, minor));
  return {
    safeToSpend: major(Math.max(0, net)), netSigned: major(net), shortfallAmount: major(Math.max(0, -net)),
    status: income === 0 ? (net === 0 ? 'tight' : 'shortfall') : net > 0 ? 'surplus' : net === 0 ? 'tight' : 'shortfall',
    bufferPercent: income > 0 ? (net > 0 ? Math.round(net / income * 100) : 0) : null,
  };
}

/**
 * Planned Safe to Spend = Income - Bills & Debt - Incremental Spending Caps - Goal Contributions (- cap overage).
 * Incremental Spending Caps avoids double-counting recurring bills already included in a capped category.
 */
export function calculateSafeToSpendSummary(params: {
  monthlyIncome: number;
  billsAndDebtCommitments: number;
  categoryCommitmentsByKey?: Readonly<Record<string, number>>;
  variableCategoryCaps?: Readonly<Record<string, number>>;
  rolloverSummaries?: Readonly<Record<string, CategoryRolloverSummary>>;
  actualSpendingByKey?: Readonly<Record<string, number>>;
  goalContributionsTotal?: number;
  currencyCode: string;
}): SafeToSpendSummary {
  const {
    monthlyIncome,
    billsAndDebtCommitments,
    categoryCommitmentsByKey = {},
    variableCategoryCaps = {},
    rolloverSummaries = {},
    actualSpendingByKey = {},
    goalContributionsTotal = 0,
    currencyCode,
  } = params;
  getCurrency(currencyCode);

  let incrementalCapsMinor = 0;
  let capOverageMinor = 0;
  for (const [key, rawCap] of Object.entries(variableCategoryCaps)) {
    if (!Number.isFinite(rawCap) || rawCap <= 0) continue;
    const baseCap = roundedAmount(rawCap, currencyCode);
    const committedInCat = roundedAmount(Math.max(0, categoryCommitmentsByKey[key] ?? 0), currencyCode);
    const incremental = Math.max(0, baseCap - committedInCat);
    incrementalCapsMinor += moneyFromMajor(incremental, currencyCode).minorUnits;

    const effectiveCap = rolloverSummaries[key]?.effectiveCap ?? baseCap;
    const spent = roundedAmount(Math.max(0, actualSpendingByKey[key] ?? 0), currencyCode);
    if (spent > effectiveCap) {
      capOverageMinor += moneyFromMajor(roundedAmount(spent - effectiveCap, currencyCode), currencyCode).minorUnits;
    }
  }

  const income = moneyFromMajor(roundedAmount(Math.max(0, monthlyIncome), currencyCode), currencyCode);
  const bills = moneyFromMajor(roundedAmount(Math.max(0, billsAndDebtCommitments), currencyCode), currencyCode);
  const goals = moneyFromMajor(roundedAmount(Math.max(0, goalContributionsTotal), currencyCode), currencyCode);
  const netMinor = income.minorUnits - bills.minorUnits - incrementalCapsMinor - goals.minorUnits - capOverageMinor;

  return {
    income: moneyToMajor(income),
    billsAndDebt: moneyToMajor(bills),
    incrementalCaps: moneyToMajor(makeMoney(currencyCode, incrementalCapsMinor)),
    goalContributions: moneyToMajor(goals),
    capOverage: moneyToMajor(makeMoney(currencyCode, capOverageMinor)),
    safeToSpend: moneyToMajor(makeMoney(currencyCode, Math.max(0, netMinor))),
    status: netMinor > 0 ? 'surplus' : netMinor === 0 ? 'tight' : 'deficit',
  };
}


export function calculateSafeExtraVariableCapOverage(params: {
  categories: readonly ExpenseCategoryBreakdown[];
  variableCategoryCaps?: Readonly<Record<string, number>>;
  rolloverSummaries?: Readonly<Record<string, CategoryRolloverSummary>>;
  singlePurchaseTxIds: ReadonlySet<string>;
  currencyCode: string;
}): number {
  const {
    categories,
    variableCategoryCaps = {},
    rolloverSummaries = {},
    singlePurchaseTxIds,
    currencyCode,
  } = params;
  getCurrency(currencyCode);

  let totalOverageMinor = 0;
  for (const category of categories) {
    const rawCap = variableCategoryCaps[category.categoryKey];
    if (rawCap !== undefined && (!Number.isFinite(rawCap) || rawCap <= 0)) continue;
    const rolloverEffectiveCap = rolloverSummaries[category.categoryKey]?.effectiveCap;
    const effectiveCap =
      typeof rolloverEffectiveCap === 'number' && Number.isFinite(rolloverEffectiveCap) && rolloverEffectiveCap > 0
        ? rolloverEffectiveCap
        : typeof rawCap === 'number' && Number.isFinite(rawCap) && rawCap > 0
          ? roundedAmount(rawCap, currencyCode)
          : 0;
    if (effectiveCap <= 0) continue;

    const categoryAmountMinor = moneyFromMajor(
      roundedAmount(Math.max(0, category.amount), currencyCode),
      currencyCode,
    ).minorUnits;
    const effectiveCapMinor = moneyFromMajor(
      roundedAmount(effectiveCap, currencyCode),
      currencyCode,
    ).minorUnits;
    const overageMinor = Math.max(0, categoryAmountMinor - effectiveCapMinor);
    if (overageMinor <= 0) continue;

    let singlePurchaseSpendMinor = 0;
    for (const tx of category.items) {
      if (singlePurchaseTxIds.has(tx.id) && tx.amount.currency === currencyCode && tx.amount.minorUnits > 0) {
        singlePurchaseSpendMinor += tx.amount.minorUnits;
      }
    }
    totalOverageMinor += Math.max(0, overageMinor - singlePurchaseSpendMinor);
  }

  return moneyToMajor(makeMoney(currencyCode, totalOverageMinor));
}
