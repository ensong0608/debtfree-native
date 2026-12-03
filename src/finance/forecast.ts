// @ts-ignore TS5097: direct Node tests load TypeScript modules by extension.
import { addCalendarDays, daysInMonth, parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097
import { isAnnualFeeTransaction } from './annual-fees.ts';
// @ts-ignore TS5097
import { getObligationCycle, type ObligationSchedules } from './obligation-schedule.ts';
// @ts-ignore TS5097
import { matchPaymentsToObligation, resolveEffectiveDebtSchedule } from './payment-matching.ts';
// @ts-ignore TS5097
import { unifiedLoanRuntime, type LoanBillPairingMap } from './loan-bill-pairing.ts';
// @ts-ignore TS5097
import { makeMoney, moneyFromMajor, moneyToMajor } from './money.ts';
// @ts-ignore TS5097
import { getPaydaysInMonth, type AdditionalIncomeSource, type DebtItem, type IrregularBillSchedule, type PayFrequency } from '../onboarding-domain.ts';
// @ts-ignore TS5097
import { type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097
import { resolveRecurringBillDate, type RecurringBill } from './recurring-bills.ts';

export type ForecastBill = Readonly<{
  id: string;
  date: DateOnly;
  label: string;
  subtitle: string;
  amount: number;
  kind: 'debt_minimum' | 'recurring_bill' | 'annual_fee';
}>;

export type ForecastPaydayWindow = Readonly<{
  id: string;
  kind: 'before_first_payday' | 'payday';
  paydayDate: DateOnly | null;
  sources: readonly Readonly<{ name: string; amount: number }>[];
  incomeTotal: number;
  bills: readonly ForecastBill[];
  billsTotal: number;
  windowNet: number;
}>;

export type ForecastPaydayWindows = Readonly<{
  horizonDays: 30 | 60 | 90;
  totalIn: number;
  totalOut: number;
  projectedInMinusOut: number;
  paydayCount: number;
  billCount: number;
  windows: readonly ForecastPaydayWindow[];
}>;

type IncomeSource = Readonly<{
  id: string;
  name: string;
  amount: number;
  frequency: PayFrequency;
  paydayDate?: DateOnly | null;
  semiMonthlyDays?: readonly [number, number] | null;
}>;

type RawBill = ForecastBill & Readonly<{ minorUnits: bigint }>;

function monthDate(month: string, day: number): DateOnly {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return parseDateOnly(`${month}-${String(Math.min(day, daysInMonth(year, monthNumber))).padStart(2, '0')}`);
}

function titleWords(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

function monthsCoveringRange(start: DateOnly, end: DateOnly): string[] {
  const months: string[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const lastYear = Number(end.slice(0, 4));
  const lastMonth = Number(end.slice(5, 7));
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month === 13) { year += 1; month = 1; }
  }
  return months;
}

function shiftMonth(month: string, amount: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + amount;
  const year = Math.floor(index / 12);
  const targetMonth = index % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
}

function recurrenceDates(
  bill: RecurringBill,
  schedule: IrregularBillSchedule | undefined,
  start: DateOnly,
  end: DateOnly,
): DateOnly[] {
  const frequency = schedule?.frequency ?? 'monthly';
  const step = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[frequency];
  const anchor = schedule?.nextDueDate;
  const dates: DateOnly[] = [];
  if (anchor) {
    for (let n = 0; n < 1200; n += 1) {
      const date = monthDate(shiftMonth(anchor.slice(0, 7), n * step), Number(anchor.slice(8, 10)));
      if (date > end) break;
      if (date >= start) dates.push(date);
    }
    return dates;
  }
  for (let n = 0; n < 5; n += 1) {
    const date = resolveRecurringBillDate(shiftMonth(start.slice(0, 7), n * step), bill.dueDay);
    if (date >= start && date <= end) dates.push(date);
  }
  return dates;
}

function createPaydayMap(params: {
  todayDate: DateOnly;
  endDate: DateOnly;
  primaryIncomeAmount: number;
  primaryIncomeName?: string;
  primaryPayFrequency: PayFrequency;
  primaryPaydayDate?: DateOnly | null;
  primarySemiMonthlyDays?: readonly [number, number] | null;
  additionalIncomes: readonly AdditionalIncomeSource[];
  currencyCode: string;
  horizonDays: 30 | 60 | 90;
}): Map<DateOnly, { sources: { name: string; amount: number }[]; minorUnits: bigint }> {
  const incomes: IncomeSource[] = [
    {
      id: 'primary',
      name: params.primaryIncomeName?.trim() || 'Primary Income',
      amount: params.primaryIncomeAmount,
      frequency: params.primaryPayFrequency,
      paydayDate: params.primaryPaydayDate,
      semiMonthlyDays: params.primarySemiMonthlyDays,
    },
    ...params.additionalIncomes.map(source => ({ ...source, name: source.name.trim() || 'Income' })),
  ];
  const months = monthsCoveringRange(params.todayDate, params.endDate);
  const result = new Map<DateOnly, { sources: { name: string; amount: number }[]; minorUnits: bigint }>();

  const addIncome = (date: DateOnly, source: IncomeSource) => {
    if (date < params.todayDate || date > params.endDate || !(source.amount > 0)) return;
    const money = moneyFromMajor(source.amount, params.currencyCode);
    const payday = result.get(date) ?? { sources: [], minorUnits: 0n };
    payday.sources.push({ name: source.name, amount: moneyToMajor(money) });
    payday.minorUnits += BigInt(money.minorUnits);
    result.set(date, payday);
  };

  for (const source of incomes) {
    if (!(source.amount > 0)) continue;
    let sourceHasPaydays = false;
    for (const month of months) {
      const dates = getPaydaysInMonth(month, source.frequency, source.paydayDate, source.semiMonthlyDays);
      sourceHasPaydays ||= dates.length > 0;
      for (const date of dates) {
        if (date >= params.todayDate && date <= params.endDate) {
          addIncome(date, source);
        }
      }
    }
    if (sourceHasPaydays) continue;

    if (source.frequency === 'weekly' || source.frequency === 'biweekly') {
      const step = source.frequency === 'weekly' ? 7 : 14;
      for (let offset = 2; offset <= params.horizonDays; offset += step) {
        const date = addCalendarDays(params.todayDate, offset);
        if (date <= params.endDate) addIncome(date, source);
      }
    } else if (source.frequency === 'monthly') {
      const upcomingMonth = months.find(month => month > params.todayDate.slice(0, 7));
      if (upcomingMonth) addIncome(parseDateOnly(`${upcomingMonth}-01`), source);
    }
  }
  return result;
}

export function buildForecastPaydayWindows(params: {
  todayDate: DateOnly;
  horizonDays: 30 | 60 | 90;
  primaryIncomeAmount: number;
  primaryIncomeName?: string;
  primaryPayFrequency?: PayFrequency;
  primaryPaydayDate?: DateOnly | null;
  primarySemiMonthlyDays?: readonly [number, number] | null;
  additionalIncomes?: readonly AdditionalIncomeSource[];
  recurringBills: readonly RecurringBill[];
  debts: readonly DebtItem[];
  transactions: readonly LedgerTransaction[];
  currencyCode?: string;
  irregularBillScheduleByBillId?: Readonly<Record<string, IrregularBillSchedule>>;
  obligationSchedules?: ObligationSchedules;
  loanBillPairingByDebtId?: LoanBillPairingMap;
  archivedPaidOffDebtIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  excludedObligationDebtIds?: readonly string[];
  excludedObligationBillIds?: readonly string[];
}): ForecastPaydayWindows {
  const todayDate = parseDateOnly(params.todayDate);
  const endDate = addCalendarDays(todayDate, params.horizonDays);
  const currencyCode = params.currencyCode ?? 'USD';
  const additionalIncomes = params.additionalIncomes ?? [];
  const archived = new Set(params.archivedPaidOffDebtIds ?? []);
  const excludedDebtIds = new Set(params.excludedObligationDebtIds ?? []);
  const excludedBillIds = new Set(params.excludedObligationBillIds ?? []);
  const months = monthsCoveringRange(todayDate, endDate);
  const rawBills: RawBill[] = [];
  const seenBills = new Set<string>();
  const addBill = (bill: ForecastBill, minorUnits: bigint) => {
    if (bill.date < todayDate || bill.date > endDate) return;
    const key = `${bill.id}:${bill.date}:${bill.kind}`;
    if (seenBills.has(key)) return;
    seenBills.add(key);
    rawBills.push({ ...bill, minorUnits });
  };

  const runtime = unifiedLoanRuntime({
    debts: params.debts,
    bills: params.recurringBills,
    pairings: params.loanBillPairingByDebtId,
    archived: params.archivedPaidOffDebtIds,
    currency: currencyCode,
  });
  const excludedUnifiedBills = new Set(runtime.excludedBillIds);
  const excludedUnifiedDebts = new Set([
    ...runtime.excludedDebtIds,
    ...Object.keys(runtime.legacyPairs),
    ...archived,
  ]);

  for (const bill of params.recurringBills) {
    if (!bill.active || bill.paymentMethod !== 'debit' || excludedBillIds.has(bill.id) || excludedUnifiedBills.has(bill.id)) continue;
    const schedule = params.obligationSchedules?.[`bill:${bill.id}`];
    const irregular = params.irregularBillScheduleByBillId?.[bill.id];
    const frequency = irregular?.frequency ?? 'monthly';
    const dueCycles = new Map<string, DateOnly>();
    if (frequency === 'monthly') {
      const cycleMonths = new Set([...months, ...Object.keys(schedule?.cycleDueDayOverrides ?? {})]);
      for (const month of cycleMonths) dueCycles.set(month, resolveRecurringBillDate(month, bill.dueDay));
    } else {
      for (const date of recurrenceDates(bill, irregular, todayDate, endDate)) dueCycles.set(date.slice(0, 7), date);
      for (const month of Object.keys(schedule?.cycleDueDayOverrides ?? {})) {
        const cycle = schedule ? getObligationCycle(schedule, month) : null;
        if (cycle && cycle.dueDate >= todayDate && cycle.dueDate <= endDate) dueCycles.set(month, cycle.dueDate);
      }
    }
    for (const [cycleMonth, fallbackDate] of dueCycles) {
      const cycle = schedule ? getObligationCycle(schedule, cycleMonth) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const date = cycle?.dueDate ?? fallbackDate;
      if (date < todayDate || date > endDate) continue;
      const required = cycle?.amount ?? bill.amount;
      const match = matchPaymentsToObligation({
        kind: 'bill', bill, billId: bill.id, dueDate: parseDateOnly(date), dueCycleMonth: cycleMonth, requiredAmount: required,
      }, params.transactions, { currencyCode });
      if (match.remainingAmount.minorUnits <= 0) continue;
      addBill({
        id: bill.id, date, label: bill.name, subtitle: titleWords(bill.category), amount: moneyToMajor(match.remainingAmount), kind: 'recurring_bill',
      }, BigInt(match.remainingAmount.minorUnits));
    }
  }

  for (const debt of params.debts) {
    if (excludedDebtIds.has(debt.id) || excludedUnifiedDebts.has(debt.id) || debt.balance <= 0 || debt.minimumPayment <= 0 || !debt.dueDay) continue;
    const schedule = resolveEffectiveDebtSchedule(params.obligationSchedules, debt.id, params.historicalBillIdsByDebtId?.[debt.id]);
    const cycleMonths = new Set([...months, ...Object.keys(schedule?.cycleDueDayOverrides ?? {})]);
    for (const month of cycleMonths) {
      const cycle = schedule ? getObligationCycle(schedule, month) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const date = cycle?.dueDate ?? resolveRecurringBillDate(month, debt.dueDay);
      if (date < todayDate || date > endDate) continue;
      const required = cycle?.amount ?? moneyFromMajor(debt.minimumPayment, currencyCode);
      const match = matchPaymentsToObligation({
        kind: 'debt', debt, accountId: debt.id, dueDate: parseDateOnly(date), dueCycleMonth: month, requiredAmount: required,
        historicalBillIds: params.historicalBillIdsByDebtId?.[debt.id],
      }, params.transactions, { currencyCode });
      if (match.remainingAmount.minorUnits <= 0) continue;
      addBill({
        id: `minimum:${debt.id}:${month}`, date, label: debt.name, subtitle: `${titleWords(debt.category)} · Minimum`,
        amount: moneyToMajor(match.remainingAmount), kind: 'debt_minimum',
      }, BigInt(match.remainingAmount.minorUnits));
    }
  }

  for (const debt of params.debts) {
    const renewalDate = debt.annualFeeNextDueDate;
    if (debt.category !== 'Credit card' || archived.has(debt.id) || excludedDebtIds.has(debt.id) || !renewalDate || !debt.annualFeeAmount || debt.annualFeeAmount <= 0) continue;
    if (renewalDate < todayDate || renewalDate > endDate) continue;
    if (params.transactions.some(tx => isAnnualFeeTransaction(tx, debt.id, renewalDate))) continue;
    const amount = moneyFromMajor(debt.annualFeeAmount, currencyCode);
    addBill({
      id: `annual-fee:${debt.id}:${renewalDate}`, date: renewalDate, label: debt.name, subtitle: 'Annual fee',
      amount: moneyToMajor(amount), kind: 'annual_fee',
    }, BigInt(amount.minorUnits));
  }

  rawBills.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const paydays = createPaydayMap({
    todayDate,
    endDate,
    primaryIncomeAmount: params.primaryIncomeAmount,
    primaryIncomeName: params.primaryIncomeName,
    primaryPayFrequency: params.primaryPayFrequency ?? 'monthly',
    primaryPaydayDate: params.primaryPaydayDate,
    primarySemiMonthlyDays: params.primarySemiMonthlyDays,
    additionalIncomes,
    currencyCode,
    horizonDays: params.horizonDays,
  });
  const paydayDates = [...paydays.keys()].sort();
  const incomeMinor = [...paydays.values()].reduce((sum, payday) => sum + payday.minorUnits, 0n);
  const billsMinor = rawBills.reduce((sum, bill) => sum + bill.minorUnits, 0n);
  const toMajor = (minor: bigint) => moneyToMajor(makeMoney(currencyCode, Number(minor)));
  const windows: ForecastPaydayWindow[] = [];

  if (paydayDates.length > 0) {
    const beforeBills = rawBills.filter(bill => bill.date < paydayDates[0]);
    if (beforeBills.length > 0) {
      const total = beforeBills.reduce((sum, bill) => sum + bill.minorUnits, 0n);
      windows.push({
        id: 'before-first-payday', kind: 'before_first_payday', paydayDate: null, sources: [], incomeTotal: 0,
        bills: beforeBills.map(toForecastBill), billsTotal: toMajor(total), windowNet: toMajor(-total),
      });
    }
  }
  paydayDates.forEach((paydayDate, index) => {
    const nextPayday = paydayDates[index + 1];
    const payday = paydays.get(paydayDate)!;
    const assigned = rawBills.filter(bill => bill.date >= paydayDate && (!nextPayday || bill.date < nextPayday));
    const assignedMinor = assigned.reduce((sum, bill) => sum + bill.minorUnits, 0n);
    windows.push({
      id: `payday:${paydayDate}`, kind: 'payday', paydayDate, sources: payday.sources, incomeTotal: toMajor(payday.minorUnits),
      bills: assigned.map(toForecastBill), billsTotal: toMajor(assignedMinor),
      windowNet: toMajor(payday.minorUnits - assignedMinor),
    });
  });

  if (paydayDates.length === 0 && rawBills.length > 0) {
    const total = rawBills.reduce((sum, bill) => sum + bill.minorUnits, 0n);
    windows.push({
      id: 'before-first-payday', kind: 'before_first_payday', paydayDate: null, sources: [], incomeTotal: 0,
      bills: rawBills.map(toForecastBill), billsTotal: toMajor(total), windowNet: toMajor(-total),
    });
  }

  return {
    horizonDays: params.horizonDays,
    totalIn: toMajor(incomeMinor),
    totalOut: toMajor(billsMinor),
    projectedInMinusOut: toMajor(incomeMinor - billsMinor),
    paydayCount: paydayDates.length,
    billCount: rawBills.length,
    windows,
  };
}

function toForecastBill({ id, date, label, subtitle, amount, kind }: RawBill): ForecastBill {
  return { id, date, label, subtitle, amount, kind };
}
