// @ts-ignore TS5097: direct Node tests load TypeScript modules by extension.
import { householdDate, getNextMonthString, parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097
import { type Money } from './money.ts';
// @ts-ignore TS5097
import { getObligationCycle, initializeObligationSchedule, obligationScheduleKey, updateObligationSchedule, validateObligationSchedule, type ObligationSchedule } from './obligation-schedule.ts';
// @ts-ignore TS5097
import { resolveRecurringBillDate } from './recurring-bills.ts';

/** True when this save first begins tracking an obligation due today. */
export function shouldAskPaidToday(params: { dueDay: number; today: DateOnly; isNew: boolean; legacyDueDay?: number | null; hasSchedule: boolean }): boolean {
  return (params.isNew || (!params.hasSchedule && params.legacyDueDay == null)) &&
    initializeObligationSchedule({ today: params.today, dueDay: params.dueDay, amount: { currency: 'USD', minorUnits: 0 } }).firstDueDate === params.today;
}

export type ObligationCycleMove = Readonly<{ fromMonth: string; toDate: DateOnly }>;
export type ObligationDueDateEdit = Readonly<{
  cycleMove?: ObligationCycleMove;
  protectedDueDays?: Readonly<Record<string, number>>;
  restoreSuppressedCycle?: Readonly<{ month: string; dueDay: number }>;
  monthlyBillAmountEdit?: Readonly<{ includeCurrentCycle: boolean; protectedFutureMonths: readonly string[] }>;
}>;

type ScheduleEdit = {
  kind: 'debt' | 'bill'; id: string; today: DateOnly; timeZone?: string; dueDay: number; amount: Money;
  legacyDueDay?: number; legacyAmount?: Money; createdAt: string; isNew: boolean; paidToday?: boolean; existing?: ObligationSchedule;
} & ObligationDueDateEdit;

function legacySchedule(params: ScheduleEdit, historicalDueDay: number): ObligationSchedule {
  const { today, timeZone, amount } = params;
  let createdDate: DateOnly;
  try {
    const createdAt = new Date(params.createdAt);
    createdDate = Number.isFinite(createdAt.getTime())
      ? householdDate(createdAt, timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
      : today;
  } catch {
    createdDate = today;
  }
  if (createdDate > today) createdDate = today;
  let month = createdDate.slice(0, 7);
  let firstDueDate = resolveRecurringBillDate(month, historicalDueDay);
  if (firstDueDate < createdDate) {
    month = getNextMonthString(month);
    firstDueDate = resolveRecurringBillDate(month, historicalDueDay);
  }
  return {
    firstDueDate, acknowledgedPaidCycles: [],
    terms: [{ effectiveMonth: month, dueDay: historicalDueDay, amount: params.legacyAmount ?? amount }],
  };
}

function applyMonthlyBillAmountEdit(schedule: ObligationSchedule, params: ScheduleEdit): ObligationSchedule {
  const { today, amount, legacyAmount, monthlyBillAmountEdit } = params;
  const month = today.slice(0, 7);
  const current = getObligationCycle(schedule, month);
  const canUpdateCurrent = monthlyBillAmountEdit?.includeCurrentCycle && current &&
    !current.acknowledgedPaid && current.dueDate >= today &&
    current.amount.currency === legacyAmount?.currency && current.amount.minorUnits === legacyAmount?.minorUnits;
  const first = schedule.terms[0];
  const nextMonth = getNextMonthString(month);
  const startMonth = canUpdateCurrent ? month : first.effectiveMonth > nextMonth ? first.effectiveMonth : nextMonth;
  // Existing later terms have no provenance to distinguish a scheduled change
  // from an earlier edit. Keep those boundaries and their amounts intact.
  const futureTerm = schedule.terms.find((term, index) => term.effectiveMonth > month && (
    index > 0 || term.dueDay !== params.legacyDueDay ||
    term.amount.currency !== legacyAmount?.currency || term.amount.minorUnits !== legacyAmount?.minorUnits
  ));
  const boundary = futureTerm?.effectiveMonth;
  if (boundary && startMonth >= boundary) return schedule;

  const startTerm = schedule.terms.filter(term => term.effectiveMonth <= startMonth).at(-1)!;
  if (startTerm.amount.currency !== amount.currency) throw new RangeError('Obligation amount currency cannot change');
  if (startTerm.amount.minorUnits === amount.minorUnits) return schedule;

  const protectedMonths = new Set(monthlyBillAmountEdit?.protectedFutureMonths ?? []);
  const transitions = new Set([startMonth]);
  for (const protectedMonth of protectedMonths) {
    if (protectedMonth < startMonth || (boundary && protectedMonth >= boundary)) continue;
    transitions.add(protectedMonth);
    const after = getNextMonthString(protectedMonth);
    if (!boundary || after < boundary) transitions.add(after);
  }
  const terms = schedule.terms.filter(term => term.effectiveMonth < startMonth);
  for (const effectiveMonth of [...transitions].sort()) {
    const nextAmount = protectedMonths.has(effectiveMonth) ? startTerm.amount : amount;
    const previous = terms.at(-1);
    if (effectiveMonth === startMonth || previous?.amount.minorUnits !== nextAmount.minorUnits) {
      terms.push({ ...startTerm, effectiveMonth, amount: nextAmount });
    }
  }
  terms.push(...schedule.terms.filter(term => term.effectiveMonth > startMonth));
  const updated = { ...schedule, terms };
  validateObligationSchedule(updated);
  return updated;
}

/** Prepare an editor schedule while anchoring first-time tracking on today. */
export function prepareObligationEditorSchedule(params: ScheduleEdit): ObligationSchedule {
  const { today, dueDay, amount, cycleMove, protectedDueDays, restoreSuppressedCycle } = params;
  obligationScheduleKey(params.kind, params.id);
  if (!params.existing && (params.isNew || params.legacyDueDay == null)) {
    return initializeObligationSchedule({ today, dueDay, amount, paidToday: params.paidToday });
  }
  const schedule = params.existing ?? legacySchedule(params, params.legacyDueDay!);
  validateObligationSchedule(schedule);
  if (params.kind === 'bill' && !params.isNew && params.dueDay === params.legacyDueDay && params.monthlyBillAmountEdit) {
    return applyMonthlyBillAmountEdit(schedule, params);
  }
  const latest = schedule.terms[schedule.terms.length - 1];
  const todayMonth = today.slice(0, 7);
  const nextMonth = getNextMonthString(todayMonth);
  const termsUnchanged = latest.dueDay === dueDay && latest.amount.currency === amount.currency && latest.amount.minorUnits === amount.minorUnits;
  let updated = termsUnchanged ? schedule : updateObligationSchedule(schedule, {
    effectiveMonth: latest.effectiveMonth > nextMonth ? latest.effectiveMonth : nextMonth,
    dueDay, amount,
  }, today);
  if (protectedDueDays && Object.keys(protectedDueDays).length > 0) {
    updated = { ...updated, cycleDueDayOverrides: { ...updated.cycleDueDayOverrides, ...protectedDueDays } };
    validateObligationSchedule(updated);
  }
  if (restoreSuppressedCycle && updated.cycleDueDayOverrides?.[restoreSuppressedCycle.month] === null) {
    const { month: restoreMonth, dueDay: restoreDueDay } = restoreSuppressedCycle;
    const overrides: Record<string, number | null> = { ...updated.cycleDueDayOverrides };
    delete overrides[restoreMonth];
    const applyOverrides = (nextOverrides: Record<string, number | null>): ObligationSchedule => {
      if (Object.keys(nextOverrides).length > 0) {
        return { ...updated, cycleDueDayOverrides: nextOverrides };
      }
      const { cycleDueDayOverrides: _omitted, ...rest } = updated;
      return rest;
    };
    const candidate = applyOverrides(overrides);
    const resolvedCycle = getObligationCycle(candidate, restoreMonth);
    if (resolvedCycle?.dueDay !== restoreDueDay) {
      overrides[restoreMonth] = restoreDueDay;
    }
    updated = applyOverrides(overrides);
    validateObligationSchedule(updated);
  }
  if (!cycleMove) return updated;

  const { fromMonth, toDate } = cycleMove;
  const targetMonth = parseDateOnly(toDate).slice(0, 7);
  const sourceCycle = getObligationCycle(schedule, fromMonth);
  const bringsFirstCycleForward = fromMonth === nextMonth && targetMonth === todayMonth &&
    schedule.firstDueDate.slice(0, 7) === fromMonth && schedule.terms.length === 1 &&
    !schedule.cycleDueDayOverrides;
  const sourceMonthAllowed = fromMonth === todayMonth || getNextMonthString(fromMonth) === todayMonth || bringsFirstCycleForward;
  if (!sourceMonthAllowed || targetMonth < todayMonth || targetMonth > nextMonth ||
      toDate < today || resolveRecurringBillDate(targetMonth, dueDay) !== toDate) {
    throw new RangeError('Invalid obligation cycle move');
  }
  if (schedule.acknowledgedPaidCycles.includes(fromMonth) || schedule.acknowledgedPaidCycles.includes(targetMonth)) {
    throw new RangeError('Cannot move an acknowledged cycle');
  }
  if (protectedDueDays?.[targetMonth] !== undefined &&
      resolveRecurringBillDate(targetMonth, protectedDueDays[targetMonth]) !== toDate) {
    throw new RangeError('Cannot move to a cycle with recorded payment activity on another date');
  }
  if (bringsFirstCycleForward) {
    const first = initializeObligationSchedule({ today, dueDay, amount });
    return updated.cycleDueDayOverrides ? { ...first, cycleDueDayOverrides: updated.cycleDueDayOverrides } : first;
  }
  if (!sourceCycle && !(fromMonth !== targetMonth && schedule.cycleDueDayOverrides?.[fromMonth] === null)) {
    throw new RangeError('Source cycle does not exist');
  }

  const overrides = { ...updated.cycleDueDayOverrides };
  if (fromMonth !== targetMonth) overrides[fromMonth] = null;
  if (getObligationCycle(updated, targetMonth)?.dueDate !== toDate) overrides[targetMonth] = dueDay;
  const moved = { ...updated, cycleDueDayOverrides: overrides };
  validateObligationSchedule(moved);
  if (!getObligationCycle(moved, targetMonth)) throw new RangeError('Target cycle precedes the obligation start');
  return moved;
}
