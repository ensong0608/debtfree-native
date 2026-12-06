// @ts-ignore TS5097
import { addMoney, makeMoney, moneyFromMajor, moneyToMajor } from './money.ts';
// @ts-ignore TS5097
import { calculateBillMonthlyReserveSafe, summarizeMonthlyExpenses } from './budget.ts';
// @ts-ignore TS5097
import { isLiquidCashType, calculateEmergencyFundRunway, type CashAccount, type SavingsGoal } from './cash-accounts.ts';
// @ts-ignore TS5097
import { extractBillIdFromTxId, extractBillIdsFromMemo } from './bill-identity.ts';
// @ts-ignore TS5097
import { getObligationCycle, type ObligationSchedules } from './obligation-schedule.ts';
// @ts-ignore TS5097
import { matchPaymentsToObligation, resolveEffectiveDebtSchedule } from './payment-matching.ts';
// @ts-ignore TS5097
import { unifiedLoanRuntime, type LoanBillPairingMap } from './loan-bill-pairing.ts';
// @ts-ignore TS5097
import { parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097
import { type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097
import { type RecurringBill, type RecurringBillCategory } from './recurring-bills.ts';
// @ts-ignore TS5097
import { type AdditionalIncomeSource, type DebtItem, type IrregularBillSchedule, type PayFrequency } from '../onboarding-domain.ts';

type ScheduleMap = Readonly<Record<string, IrregularBillSchedule>>;

export type PriceHikeAlert = Readonly<{
  billId: string;
  billName: string;
  category: RecurringBillCategory;
  priorAmount: number;
  newAmount: number;
  delta: number;
  percentIncrease: number | null;
  detectedDate: string;
  source: 'transaction' | 'bill_schedule';
}>;

export type UpcomingRenewal30d = Readonly<{
  date: DateOnly;
  daysUntil: number;
  id: string;
  name: string;
  amount: number;
  kind: 'subscription' | 'irregular_bill' | 'annual_fee';
  frequency: string;
}>;

export type SubscriptionCreepSummary = Readonly<{
  monthlyTotal: number;
  annualizedTotal: number;
  subscriptionCount: number;
  upcomingRenewals30d: UpcomingRenewal30d[];
  priceHikes: PriceHikeAlert[];
}>;

export type CashflowProjectionEvent = Readonly<{
  date: DateOnly;
  id: string;
  name: string;
  amount: number;
  kind: 'income' | 'bill' | 'debt';
  balance: number;
}>;

export type TightWeekWarning = Readonly<{
  startDate: DateOnly;
  endDate: DateOnly;
  minBalance: number;
  status: 'deficit' | 'tight';
}>;

export type CashflowProjectionSummary = Readonly<{
  horizonDays: 30 | 60 | 90;
  startingBalance: number;
  hasCashAccounts: boolean;
  endingBalance: number;
  lowestBalance: number;
  lowestBalanceDate: DateOnly;
  totalInflows: number;
  totalOutflows: number;
  tightThreshold: number;
  tightWeeks: TightWeekWarning[];
  events: CashflowProjectionEvent[];
}>;

export type HouseholdMonthlyCheckInSummary = Readonly<{
  month: string;
  income: number;
  spending: number;
  livingSpending: number;
  debtPaydown: number;
  cardCharges: number;
  netSaved: number;
  savingsRatePercent: number | null;
  goalsSavedTotal: number;
  goalsTargetTotal: number;
  goalsProgressPercent: number;
  activeGoalsCount: number;
  topGoal: Readonly<{
    name: string;
    progressPercent: number;
    savedAmount: number;
    targetAmount: number;
  }> | null;
  isSharedHousehold: boolean;
  memberCount: number;
  householdName?: string;
  status: 'on_track' | 'tight' | 'extra_paydown' | 'overspent';
  summaryLine: string;
}>;

function addDays(date: DateOnly, days: number): DateOnly {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parseDateOnly(parsed.toISOString().slice(0, 10));
}

function monthDate(month: string, day: number): DateOnly {
  const [y, m] = month.split('-').map(Number);
  const clamped = Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate());
  return parseDateOnly(`${month}-${String(clamped).padStart(2, '0')}`);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

function monthsCoveringRange(start: DateOnly, end: DateOnly): string[] {
  const months: string[] = [];
  let cursor = start.slice(0, 7);
  const endMonth = end.slice(0, 7);
  while (cursor <= endMonth && months.length < 24) {
    months.push(cursor);
    cursor = shiftMonth(cursor, 1);
  }
  return months;
}

function daysBetween(a: DateOnly, b: DateOnly): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function roundCurrency(amount: number, currencyCode: string): number {
  return moneyToMajor(moneyFromMajor(amount, currencyCode));
}

function linkedBillTransactions(bill: RecurringBill, transactions: readonly LedgerTransaction[]): LedgerTransaction[] {
  return transactions
    .filter(
      tx =>
        tx.deletedAt === null &&
        !tx.isPending &&
        tx.source !== 'reconciliation' &&
        (extractBillIdFromTxId(tx.id) === bill.id || extractBillIdsFromMemo(tx.memo).has(bill.id)),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

function buildPriceHikeAlert(
  bill: RecurringBill,
  priorAmount: number,
  newAmount: number,
  detectedDate: string,
  source: 'transaction' | 'bill_schedule',
  currencyCode: string,
): PriceHikeAlert {
  const delta = roundCurrency(newAmount - priorAmount, currencyCode);
  return {
    billId: bill.id,
    billName: bill.name,
    category: bill.category,
    priorAmount: roundCurrency(priorAmount, currencyCode),
    newAmount: roundCurrency(newAmount, currencyCode),
    delta,
    percentIncrease: priorAmount > 0 ? Math.round(((newAmount - priorAmount) / priorAmount) * 1000) / 10 : null,
    detectedDate,
    source,
  };
}

export function detectBillPriceHikes(params: {
  recurringBills: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  currencyCode?: string;
}): PriceHikeAlert[] {
  const currency = params.currencyCode ?? 'USD';
  const alerts: PriceHikeAlert[] = [];
  for (const bill of params.recurringBills) {
    if (!bill.active) continue;
    const txs = linkedBillTransactions(bill, params.transactions);
    const last = txs.at(-1);
    if (!last) continue;
    const previous = txs.at(-2);
    const lastAmount = moneyToMajor(last.amount);
    if (previous && lastAmount > 0 && lastAmount > moneyToMajor(previous.amount)) {
      alerts.push(buildPriceHikeAlert(bill, moneyToMajor(previous.amount), lastAmount, last.date, 'transaction', currency));
      continue;
    }
    const scheduledAmount = moneyToMajor(bill.amount);
    if (scheduledAmount > lastAmount && lastAmount > 0) {
      alerts.push(
        buildPriceHikeAlert(
          bill,
          lastAmount,
          scheduledAmount,
          bill.updatedAt?.slice(0, 10) ?? last.date,
          'bill_schedule',
          currency,
        ),
      );
    }
  }
  return alerts;
}

export function checkEntryPriceHike(params: {
  bill: RecurringBill;
  candidateAmount: number;
  transactions: readonly LedgerTransaction[];
  mode?: 'transaction' | 'bill_edit';
  currencyCode?: string;
}): PriceHikeAlert | null {
  const { bill, candidateAmount, transactions, mode = 'transaction', currencyCode = bill.amount.currency } = params;
  if (!Number.isFinite(candidateAmount) || candidateAmount <= 0) return null;
  const lastTx = linkedBillTransactions(bill, transactions).at(-1);
  const scheduledMajor = moneyToMajor(bill.amount);
  const lastTxMajor = lastTx ? moneyToMajor(lastTx.amount) : 0;
  const prior = mode === 'bill_edit'
    ? scheduledMajor
    : lastTx && lastTxMajor > 0
      ? lastTxMajor
      : scheduledMajor;
  if (!(prior > 0) || candidateAmount <= prior) return null;
  const source = mode === 'bill_edit' ? 'bill_schedule' : 'transaction';
  const detectedDate = lastTx?.date ?? bill.updatedAt?.slice(0, 10) ?? bill.createdAt.slice(0, 10);
  return buildPriceHikeAlert(bill, prior, candidateAmount, detectedDate, source, currencyCode);
}

function datesForBill(
  bill: RecurringBill,
  schedule: IrregularBillSchedule | undefined,
  start: DateOnly,
  end: DateOnly,
): DateOnly[] {
  const frequency = schedule?.frequency ?? 'monthly';
  const stepMap: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
  const step = stepMap[frequency] ?? 1;
  const anchor = schedule?.nextDueDate;
  const dates: DateOnly[] = [];
  if (anchor) {
    let n = 0;
    while (n < 1200) {
      const date = monthDate(shiftMonth(anchor.slice(0, 7), n * step), Number(anchor.slice(8)));
      if (date > end) break;
      if (date >= start) dates.push(date);
      n += 1;
    }
    return dates;
  }
  for (let n = 0; n < 5; n += 1) {
    const date = monthDate(shiftMonth(start.slice(0, 7), n * step), bill.dueDay);
    if (date >= start && date <= end) dates.push(date);
  }
  return dates;
}

export function calculateSubscriptionCreepSummary(params: {
  recurringBills: readonly RecurringBill[];
  debts: readonly DebtItem[];
  transactions: readonly LedgerTransaction[];
  irregularBillScheduleByBillId?: ScheduleMap;
  obligationSchedules?: ObligationSchedules;
  asOfDate: DateOnly;
  currencyCode?: string;
}): SubscriptionCreepSummary {
  const currency = params.currencyCode ?? 'USD';
  const end = addDays(params.asOfDate, 30);
  const subscriptions = params.recurringBills.filter(b => b.active && b.category === 'subscription');

  let monthlyMinor = 0;
  for (const sub of subscriptions) {
    const freq = params.irregularBillScheduleByBillId?.[sub.id]?.frequency ?? 'monthly';
    monthlyMinor += calculateBillMonthlyReserveSafe(sub.amount, freq).minorUnits;
  }
  const monthlyTotal = moneyToMajor(makeMoney(currency, monthlyMinor));
  const annualizedTotal = moneyToMajor(makeMoney(currency, monthlyMinor * 12));

  const upcomingRenewals30d: UpcomingRenewal30d[] = [];
  const candidateMonths = monthsCoveringRange(params.asOfDate, end);
  for (const bill of params.recurringBills) {
    const freq = params.irregularBillScheduleByBillId?.[bill.id]?.frequency ?? 'monthly';
    if (!bill.active || (bill.category !== 'subscription' && freq === 'monthly')) continue;
    const schedule = params.obligationSchedules?.[`bill:${bill.id}`];
    let nextDate: DateOnly | null = null;
    if (schedule && freq === 'monthly') {
      for (const month of candidateMonths) {
        const cycle = getObligationCycle(schedule, month);
        if (!cycle || cycle.acknowledgedPaid) continue;
        if (cycle.dueDate >= params.asOfDate && cycle.dueDate <= end) {
          nextDate = cycle.dueDate;
          break;
        }
      }
    } else {
      const candidate = datesForBill(bill, params.irregularBillScheduleByBillId?.[bill.id], params.asOfDate, end)[0];
      if (candidate) {
        const cycle = schedule ? getObligationCycle(schedule, candidate.slice(0, 7)) : null;
        if (!schedule || (cycle && !cycle.acknowledgedPaid)) {
          const resolvedDate = cycle?.dueDate ?? candidate;
          if (resolvedDate >= params.asOfDate && resolvedDate <= end) nextDate = resolvedDate;
        }
      }
    }
    if (nextDate) {
      upcomingRenewals30d.push({
        date: nextDate,
        daysUntil: daysBetween(params.asOfDate, nextDate),
        id: bill.id,
        name: bill.name,
        amount: moneyToMajor(bill.amount),
        kind: bill.category === 'subscription' ? 'subscription' : 'irregular_bill',
        frequency: freq,
      });
    }
  }

  for (const debt of params.debts) {
    if (
      debt.category === 'Credit card' &&
      (debt.annualFeeAmount ?? 0) > 0 &&
      debt.annualFeeNextDueDate &&
      debt.annualFeeNextDueDate >= params.asOfDate &&
      debt.annualFeeNextDueDate <= end
    ) {
      upcomingRenewals30d.push({
        date: debt.annualFeeNextDueDate,
        daysUntil: daysBetween(params.asOfDate, debt.annualFeeNextDueDate),
        id: debt.id,
        name: debt.name,
        amount: roundCurrency(debt.annualFeeAmount!, currency),
        kind: 'annual_fee',
        frequency: 'annual',
      });
    }
  }

  upcomingRenewals30d.sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name));
  return {
    monthlyTotal,
    annualizedTotal,
    subscriptionCount: subscriptions.length,
    upcomingRenewals30d,
    priceHikes: detectBillPriceHikes({
      recurringBills: params.recurringBills,
      transactions: params.transactions,
      currencyCode: currency,
    }),
  };
}

export function calculateCashflowProjection(params: {
  horizonDays: 30 | 60 | 90;
  asOfDate: DateOnly;
  paydayAnchorDate?: DateOnly;
  cashAccounts: readonly CashAccount[];
  primaryIncomeAmount: number;
  primaryPayFrequency: PayFrequency;
  additionalIncomes: readonly AdditionalIncomeSource[];
  recurringBills: readonly RecurringBill[];
  debts: readonly DebtItem[];
  transactions: readonly LedgerTransaction[];
  irregularBillScheduleByBillId?: ScheduleMap;
  obligationSchedules?: ObligationSchedules;
  loanBillPairingByDebtId?: LoanBillPairingMap;
  archivedPaidOffDebtIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  currencyCode?: string;
}): CashflowProjectionSummary {
  const currency = params.currencyCode ?? 'USD';
  const end = addDays(params.asOfDate, params.horizonDays);
  const liquidAccounts = params.cashAccounts.filter(a => isLiquidCashType(a.accountType));
  let startingMoney = makeMoney(currency, 0);
  for (const acc of liquidAccounts) {
    startingMoney = addMoney(startingMoney, moneyFromMajor(acc.balance, currency));
  }
  const startingBalance = moneyToMajor(startingMoney);

  type RawEvent = { date: DateOnly; id: string; name: string; minorDelta: number; kind: 'income' | 'bill' | 'debt' };
  const rawEvents: RawEvent[] = [];

  const incomes = [
    { id: 'primary', name: 'Paycheck', amount: params.primaryIncomeAmount, frequency: params.primaryPayFrequency },
    ...params.additionalIncomes,
  ];
  const candidateMonths = monthsCoveringRange(params.asOfDate, end);
  // Default Friday anchor keeps weekly/biweekly paydays stable regardless of which day the projection is opened.
  const anchorPayDate = params.paydayAnchorDate ?? parseDateOnly('2026-01-02');
  for (const inc of incomes) {
    if (!(inc.amount > 0)) continue;
    const minor = moneyFromMajor(inc.amount, currency).minorUnits;
    if (inc.frequency === 'weekly' || inc.frequency === 'biweekly') {
      const step = inc.frequency === 'weekly' ? 7 : 14;
      const diff = daysBetween(anchorPayDate, params.asOfDate);
      const firstStepOffset = diff < 0 ? 0 : Math.floor(diff / step) + 1;
      let cursor = addDays(anchorPayDate, firstStepOffset * step);
      while (cursor <= end) {
        if (cursor > params.asOfDate) {
          rawEvents.push({
            date: cursor,
            id: inc.id,
            name: inc.name,
            minorDelta: minor,
            kind: 'income',
          });
        }
        cursor = addDays(cursor, step);
      }
    } else {
      const payDays = inc.frequency === 'monthly' ? [1] : [1, 15];
      for (const month of candidateMonths) {
        for (const day of payDays) {
          const date = monthDate(month, day);
          if (date > params.asOfDate && date <= end) {
            rawEvents.push({ date, id: inc.id, name: inc.name, minorDelta: minor, kind: 'income' });
          }
        }
      }
    }
  }

  const runtime = unifiedLoanRuntime({
    debts: params.debts,
    bills: params.recurringBills,
    pairings: params.loanBillPairingByDebtId,
    archived: params.archivedPaidOffDebtIds,
    currency,
  });
  const excludedBills = new Set(runtime.excludedBillIds);
  const excludedDebts = new Set([
    ...runtime.excludedDebtIds,
    ...Object.keys(runtime.legacyPairs),
    ...(params.archivedPaidOffDebtIds ?? []),
  ]);

  for (const bill of params.recurringBills) {
    if (!bill.active || bill.paymentMethod !== 'debit' || excludedBills.has(bill.id)) continue;
    const schedule = params.obligationSchedules?.[`bill:${bill.id}`];
    const irregular = params.irregularBillScheduleByBillId?.[bill.id];
    const freq = irregular?.frequency ?? 'monthly';
    const seenMonths = new Set<string>();
    const addBillCycle = (cycleMonth: string, fallbackDate: DateOnly) => {
      if (seenMonths.has(cycleMonth)) return;
      seenMonths.add(cycleMonth);
      const cycle = schedule ? getObligationCycle(schedule, cycleMonth) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) return;
      const date = cycle?.dueDate ?? fallbackDate;
      if (date < params.asOfDate || date > end) return;
      const required = cycle?.amount ?? bill.amount;
      const match = matchPaymentsToObligation(
        {
          kind: 'bill',
          bill,
          billId: bill.id,
          dueDate: parseDateOnly(date),
          dueCycleMonth: cycleMonth,
          requiredAmount: required,
        },
        params.transactions,
        { currencyCode: currency },
      );
      if (match.remainingAmount.minorUnits > 0n) {
        rawEvents.push({
          date,
          id: bill.id,
          name: bill.name,
          minorDelta: -match.remainingAmount.minorUnits,
          kind: 'bill',
        });
      }
    };

    if (freq === 'monthly') {
      const months = new Set([...candidateMonths, ...Object.keys(schedule?.cycleDueDayOverrides ?? {})]);
      for (const month of months) {
        addBillCycle(month, monthDate(month, bill.dueDay));
      }
    } else {
      for (const date of datesForBill(bill, irregular, params.asOfDate, end)) {
        addBillCycle(date.slice(0, 7), date);
      }
      for (const month of Object.keys(schedule?.cycleDueDayOverrides ?? {})) {
        const cycle = schedule ? getObligationCycle(schedule, month) : null;
        if (cycle && cycle.dueDate >= params.asOfDate && cycle.dueDate <= end) {
          addBillCycle(month, cycle.dueDate);
        }
      }
    }
  }

  for (const debt of params.debts) {
    if (excludedDebts.has(debt.id) || debt.balance <= 0 || debt.minimumPayment <= 0 || !debt.dueDay) continue;
    const schedule = resolveEffectiveDebtSchedule(
      params.obligationSchedules,
      debt.id,
      params.historicalBillIdsByDebtId?.[debt.id],
    );
    const months = new Set([...candidateMonths, ...Object.keys(schedule?.cycleDueDayOverrides ?? {})]);
    for (const month of months) {
      const cycle = schedule ? getObligationCycle(schedule, month) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const date = cycle?.dueDate ?? monthDate(month, debt.dueDay);
      if (date < params.asOfDate || date > end) continue;
      const required = cycle?.amount ?? moneyFromMajor(debt.minimumPayment, currency);
      const match = matchPaymentsToObligation(
        {
          kind: 'debt',
          debt,
          accountId: debt.id,
          dueDate: parseDateOnly(date),
          dueCycleMonth: month,
          requiredAmount: required,
          historicalBillIds: params.historicalBillIdsByDebtId?.[debt.id],
        },
        params.transactions,
        { currencyCode: currency },
      );
      if (match.remainingAmount.minorUnits > 0n) {
        rawEvents.push({
          date,
          id: debt.id,
          name: debt.name,
          minorDelta: -match.remainingAmount.minorUnits,
          kind: 'debt',
        });
      }
    }
  }

  rawEvents.sort((a, b) => a.date.localeCompare(b.date) || b.minorDelta - a.minorDelta);

  let balanceMinor = startingMoney.minorUnits;
  let lowestMinor = balanceMinor;
  let lowestBalanceDate: DateOnly = params.asOfDate;
  let inflowMinor = 0;
  let outflowMinor = 0;
  const events: CashflowProjectionEvent[] = [];

  for (const raw of rawEvents) {
    balanceMinor += raw.minorDelta;
    if (raw.minorDelta > 0) inflowMinor += raw.minorDelta;
    else outflowMinor -= raw.minorDelta;
    if (balanceMinor < lowestMinor) {
      lowestMinor = balanceMinor;
      lowestBalanceDate = raw.date;
    }
    events.push({
      date: raw.date,
      id: raw.id,
      name: raw.name,
      amount: moneyToMajor(makeMoney(currency, raw.minorDelta)),
      kind: raw.kind,
      balance: moneyToMajor(makeMoney(currency, balanceMinor)),
    });
  }

  const essentials = calculateEmergencyFundRunway({
    cashAccounts: params.cashAccounts,
    recurringBills: params.recurringBills,
    debts: params.debts,
    loanBillPairingByDebtId: params.loanBillPairingByDebtId,
    archivedPaidOffDebtIds: params.archivedPaidOffDebtIds,
    irregularBillScheduleByBillId: params.irregularBillScheduleByBillId,
    currencyCode: currency,
  }).monthlyCoreEssentials;
  const tightThreshold = roundCurrency(Math.max(100, essentials * 0.15), currency);

  const tightWeeks: TightWeekWarning[] = [];
  let priorWeekBalance = startingBalance;
  for (let offset = 0; offset <= params.horizonDays; offset += 7) {
    const startDate = addDays(params.asOfDate, offset);
    const endDate = addDays(params.asOfDate, Math.min(offset + 6, params.horizonDays));
    let minBalance = priorWeekBalance;
    let hasNewDip = false;
    for (const ev of events) {
      if (ev.date >= startDate && ev.date <= endDate) {
        if (ev.balance < priorWeekBalance && ev.balance < tightThreshold) hasNewDip = true;
        priorWeekBalance = ev.balance;
        if (ev.balance < minBalance) minBalance = ev.balance;
      }
    }
    if (minBalance < tightThreshold && (hasNewDip || tightWeeks.length === 0)) {
      tightWeeks.push({
        startDate,
        endDate,
        minBalance,
        status: minBalance < 0 ? 'deficit' : 'tight',
      });
    }
  }

  return {
    horizonDays: params.horizonDays,
    startingBalance,
    hasCashAccounts: liquidAccounts.length > 0,
    endingBalance: moneyToMajor(makeMoney(currency, balanceMinor)),
    lowestBalance: moneyToMajor(makeMoney(currency, lowestMinor)),
    lowestBalanceDate,
    totalInflows: moneyToMajor(makeMoney(currency, inflowMinor)),
    totalOutflows: moneyToMajor(makeMoney(currency, outflowMinor)),
    tightThreshold,
    tightWeeks,
    events,
  };
}

export function calculateHouseholdMonthlyCheckIn(params: {
  month: string;
  monthlyIncome: number;
  transactions: readonly LedgerTransaction[];
  debts: readonly DebtItem[];
  recurringBills: readonly RecurringBill[];
  savingsGoals: readonly SavingsGoal[];
  loanBillPairingByDebtId?: LoanBillPairingMap;
  archivedPaidOffDebtIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  memberCount?: number;
  householdName?: string;
  currencyCode?: string;
}): HouseholdMonthlyCheckInSummary {
  const currency = params.currencyCode ?? 'USD';
  const expense = summarizeMonthlyExpenses({
    month: params.month,
    currencyCode: currency,
    bucketByCycleMonth: true,
    transactions: params.transactions,
    debts: params.debts,
    recurringBills: params.recurringBills,
    loanBillPairingByDebtId: params.loanBillPairingByDebtId,
    archivedPaidOffDebtIds: params.archivedPaidOffDebtIds,
    historicalBillIdsByDebtId: params.historicalBillIdsByDebtId,
  });
  const income = roundCurrency(Math.max(0, params.monthlyIncome), currency);
  const spending = roundCurrency(expense.cashOutflow, currency);
  const livingSpending = roundCurrency(expense.others, currency);
  const debtPaydown = roundCurrency(expense.totalDebtPayments, currency);
  const cardCharges = roundCurrency(expense.unpaidCharges, currency);
  const netSaved = roundCurrency(income - spending, currency);
  const savingsRatePercent = income > 0 ? Math.round(((income - spending) / income) * 100) : null;

  const activeGoals = params.savingsGoals.filter(g => g.active);
  const goalsSavedTotal = roundCurrency(
    activeGoals.reduce((sum, g) => sum + Math.max(0, g.savedAmount), 0),
    currency,
  );
  const goalsTargetTotal = roundCurrency(
    activeGoals.reduce((sum, g) => sum + Math.max(0, g.targetAmount), 0),
    currency,
  );
  const goalsProgressPercent =
    goalsTargetTotal > 0 ? Math.min(100, Math.round((goalsSavedTotal / goalsTargetTotal) * 100)) : 0;

  const ranked = activeGoals
    .map(g => ({
      name: g.name,
      progressPercent: g.targetAmount > 0 ? Math.min(100, Math.round((g.savedAmount / g.targetAmount) * 100)) : 0,
      savedAmount: roundCurrency(g.savedAmount, currency),
      targetAmount: roundCurrency(g.targetAmount, currency),
    }))
    .sort((a, b) => b.progressPercent - a.progressPercent || a.name.localeCompare(b.name));

  const archivedSet = new Set(params.archivedPaidOffDebtIds ?? []);
  const requiredDebtMinimums = roundCurrency(
    params.debts.reduce(
      (sum, debt) =>
        !archivedSet.has(debt.id) && debt.balance > 0 && debt.minimumPayment > 0
          ? sum + debt.minimumPayment
          : sum,
      0,
    ),
    currency,
  );
  const memberCount = Math.max(1, params.memberCount ?? 1);
  const isSharedHousehold = memberCount > 1;
  const status: 'on_track' | 'tight' | 'extra_paydown' | 'overspent' =
    income > 0 && livingSpending > income ? 'overspent' : income > 0 && spending > income && debtPaydown > requiredDebtMinimums ? 'extra_paydown' : spending > income ? 'overspent' : savingsRatePercent !== null && savingsRatePercent < 10 ? 'tight' : 'on_track';

  const summaryLine =
    status === 'overspent'
      ? 'Spending exceeded monthly income. Review upcoming bills and caps together.'
      : status === 'extra_paydown'
        ? 'Living bills are within planned income; extra cash went toward debt paydown.'
      : status === 'tight'
        ? 'Savings rate is under 10% this month. Trim variable spend or review subscriptions.'
        : 'Positive monthly cashflow with steady progress toward household goals.';

  return {
    month: params.month,
    income,
    spending,
    livingSpending,
    debtPaydown,
    cardCharges,
    netSaved,
    savingsRatePercent,
    goalsSavedTotal,
    goalsTargetTotal,
    goalsProgressPercent,
    activeGoalsCount: activeGoals.length,
    topGoal: ranked[0] ?? null,
    isSharedHousehold,
    memberCount,
    householdName: params.householdName,
    status,
    summaryLine,
  };
}
