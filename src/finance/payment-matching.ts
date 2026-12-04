// @ts-ignore TS5097
import { getObligationCycle, obligationScheduleKey, type ObligationSchedule, type ObligationScheduleKey, type ObligationSchedules } from './obligation-schedule.ts';
// Node's direct TypeScript loader requires the extension; Expo resolves it as well.
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type DateOnly, getNextMonthString, parseDateOnly } from './calendar.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { makeMoney, type Money } from './money.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getActiveRecurringBills, resolveRecurringBillDate, type RecurringBill } from './recurring-bills.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { getCurrency } from './currencies.ts';
// @ts-ignore TS5097: no-emit typecheck without allowImportingTsExtensions.
import { type DebtItem } from '../onboarding-domain.ts';
// @ts-ignore TS5097
import { extractBillIdFromTxId, extractBillIdsFromMemo } from './bill-identity.ts';
// @ts-ignore TS5097
export { extractBillIdFromTxId, extractBillIdsFromMemo } from './bill-identity.ts';

const CYCLE_NOTE_MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function parseNotedDate(date: string): DateOnly | null {
  try {
    return parseDateOnly(date);
  } catch {
    return null;
  }
}

function resolveNotedDate(postedDate: DateOnly, month: number, day: string, statedYear?: string): DateOnly | null {
  if (month < 1 || month > 12) return null;
  let year = Number(statedYear ?? postedDate.slice(0, 4));
  if (!statedYear) {
    const monthOffset = month - Number(postedDate.slice(5, 7));
    // A yearless note may identify the posting month or its immediate neighbors.
    if (monthOffset === 11) year -= 1;
    else if (monthOffset === -11) year += 1;
    else if (Math.abs(monthOffset) > 1) return null;
  }
  return parseNotedDate(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`);
}

/** Resolve an intended cycle for an existing transaction without rewriting it. */
export function getTransactionCycleDate(tx: LedgerTransaction): DateOnly | null {
  if (tx.appliesToDate) return tx.appliesToDate;
  if (tx.category !== 'payment' || !tx.accountId || !tx.memo || tx.id.startsWith('bill:')) return null;

  // Interpret only a standalone cycle instruction, never an incidental date or amount in a note.
  const note = tx.memo.trim()
    .replace(/[.!]$/, '')
    .replace(/\s*\|\s*payment$/i, '')
    .replace(/^(?:this\s+)?payment\s+(?:is\s+)?/i, '');
  const dateText = note
    .replace(/^(?:for(?:\s+the)?|appl(?:ies|ied)\s+to|due(?:\s+(?:date|on))?)\b\s*:?\s*/i, '')
    .replace(/\s+due(?:\s+date)?$/i, '');
  if (dateText === note) return null;

  const namedDate = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i.exec(dateText);
  if (namedDate) {
    const [, monthText, day, statedYear] = namedDate;
    const name = monthText.toLowerCase().replace(/^sept$/, 'sep');
    const month = CYCLE_NOTE_MONTHS.findIndex(candidate => candidate === name || candidate.slice(0, 3) === name) + 1;
    return resolveNotedDate(tx.date, month, day, statedYear);
  }

  const slashDate = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(dateText);
  if (slashDate) {
    const [, first, second, year] = slashDate;
    const monthFirst = resolveNotedDate(tx.date, Number(first), second, year);
    const dayFirst = resolveNotedDate(tx.date, Number(second), first, year);
    // A slash date qualifies only when both orders lead to one plausible date.
    if (monthFirst && dayFirst && monthFirst !== dayFirst) return null;
    return monthFirst ?? dayFirst;
  }
  return parseNotedDate(dateText);
}

export type PaymentObligationKind = 'bill' | 'debt';

export type PaymentObligation = Readonly<{
  id?: string;
  kind: PaymentObligationKind;
  name?: string;
  dueDate: DateOnly;
  dueCycleMonth?: string; // YYYY-MM
  requiredAmount?: Money;
  accountId?: string | null;
  billId?: string | null;
  bill?: RecurringBill;
  debt?: DebtItem;
  /** A manually linked loan whose payment can settle this bill's same-month cycle. */
  linkedDebtId?: string;
  /** Immutable historical bill IDs whose bill-tagged payments settle this unified loan obligation. */
  historicalBillIds?: readonly string[];
}>;

/** Resolve the effective schedule for a unified debt, merging any preserved legacy bill
 *  schedule history (earlier terms, firstDueDate, acknowledgedPaidCycles) if present. */
export function resolveEffectiveDebtSchedule(
  schedules: ObligationSchedules | undefined,
  debtId: string,
  historicalBillIds: readonly string[] = [],
): ObligationSchedule | undefined {
  // An atomically saved debt schedule already contains the preserved bill history.
  // Never overlay the independently stored legacy schedule onto it again.
  return schedules?.[obligationScheduleKey('debt', debtId)]
    ?? historicalBillIds.map(id => schedules?.[obligationScheduleKey('bill', id)]).find(Boolean);
}

export type ObligationMatchResult = Readonly<{
  obligation: PaymentObligation;
  matchedTransactions: readonly LedgerTransaction[];
  totalPaid: Money;
  remainingAmount: Money;
  isSatisfied: boolean;
  isPartiallyPaid: boolean;
  hasAdvancePayment: boolean;
  hasLatePayment: boolean;
  extraAmount: Money;
}>;

export type ObligationSettlementStatus = 'unpaid' | 'partially_paid' | 'paid' | 'pending_confirmation';

export type ObligationPaymentState = Readonly<{
  status: ObligationSettlementStatus;
  confirmedMatch: ObligationMatchResult;
  withPendingMatch: ObligationMatchResult;
  pendingAmount: Money;
}>;

/**
 * Shared overdue obligation item returned by the central past-due calculation engine.
 */
export type OverdueObligationItem = Readonly<{
  id: string; // Unique key e.g. `${bill.id}:${cycleDueDate}` or `minimum:${debt.id}:${cycleDueDate}`
  kind: PaymentObligationKind;
  name: string;
  dueDate: DateOnly;
  dueCycleMonth: string;
  requiredAmount: Money;
  remainingAmount: Money;
  totalPaid: Money;
  isPartiallyPaid: boolean;
  isSatisfied: boolean;
  settlementStatus: ObligationSettlementStatus;
  pendingAmount: Money;
  bill?: RecurringBill;
  debt?: DebtItem;
  match: ObligationMatchResult;
  matchResult: ObligationMatchResult;
}>;

const EMPTY_TX_LIST: readonly LedgerTransaction[] = [];

type TransactionObligationIndex = Readonly<{
  length: number;
  firstTx: LedgerTransaction | undefined;
  lastTx: LedgerTransaction | undefined;
  byMonthAndAccount: Map<string, LedgerTransaction[]>;
  byMonthAndBillId: Map<string, LedgerTransaction[]>;
  implicitBillByTx?: ReadonlyMap<LedgerTransaction, string>;
}>;

const obligationIndexCache = new WeakMap<readonly LedgerTransaction[], TransactionObligationIndex>();
const NON_BILL_OUTFLOW_CATEGORIES = new Set<string>([
  'refund',
  'credit_adjustment',
  'balance_adjustment',
  'interest_adjustment',
]);

function findUnambiguousBillMatchForTx(
  tx: LedgerTransaction,
  activeBills: readonly RecurringBill[],
  cycleMonth: string,
  schedules?: ObligationSchedules,
  claimedBillIds?: ReadonlySet<string>,
): { bill: RecurringBill; dueDate: DateOnly } | null {
  const txPayee = tx.payee.trim().toLowerCase();
  const txMemo = (tx.memo ?? '').trim().toLowerCase();
  const candidates: { bill: RecurringBill; dueDate: DateOnly; nameMatch: boolean; amountMatch: boolean }[] = [];

  for (const bill of activeBills) {
    if (claimedBillIds?.has(bill.id)) continue;
    const schedule = schedules?.[obligationScheduleKey('bill', bill.id)];
    const cycle = schedule ? getObligationCycle(schedule, cycleMonth) : null;
    if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
    const requiredAmount = cycle?.amount ?? bill.amount;
    if (requiredAmount.minorUnits <= 0 || tx.amount.currency !== requiredAmount.currency) continue;

    if (bill.paymentMethod === 'debit') {
      if (tx.accountId !== null || NON_BILL_OUTFLOW_CATEGORIES.has(tx.category)) continue;
    } else {
      if (!bill.creditAccountId || tx.accountId !== bill.creditAccountId) continue;
      if (tx.category === 'payment' || NON_BILL_OUTFLOW_CATEGORIES.has(tx.category)) continue;
    }

    const billName = bill.name.trim().toLowerCase();
    const nameMatch = billName.length >= 2 && (
      txPayee === billName
      || txPayee.includes(billName)
      || (txPayee.length >= 3 && billName.includes(txPayee))
      || txMemo.includes(billName)
    );
    const amountMatch = tx.amount.minorUnits === requiredAmount.minorUnits;
    if (!nameMatch && !amountMatch) continue;

    const dueDate = cycle?.dueDate ?? resolveRecurringBillDate(cycleMonth, bill.dueDay);
    candidates.push({ bill, dueDate, nameMatch, amountMatch });
  }

  const both = candidates.filter(c => c.nameMatch && c.amountMatch);
  if (both.length === 1) return { bill: both[0].bill, dueDate: both[0].dueDate };
  const byName = candidates.filter(c => c.nameMatch);
  if (byName.length === 1) return { bill: byName[0].bill, dueDate: byName[0].dueDate };
  const byAmount = candidates.filter(c => c.amountMatch);
  if (byName.length === 0 && byAmount.length === 1) return { bill: byAmount[0].bill, dueDate: byAmount[0].dueDate };
  return null;
}

/** Automatically link a newly entered or edited transaction to an unambiguous active recurring bill. */
export function autoTagTransactionForBills(
  tx: LedgerTransaction,
  recurringBills: readonly RecurringBill[],
  schedules?: ObligationSchedules,
): LedgerTransaction {
  if (tx.deletedAt !== null || tx.isPending) return tx;
  if (extractBillIdFromTxId(tx.id) !== null || extractBillIdsFromMemo(tx.memo).size > 0) return tx;
  if (tx.accountId && tx.category === 'payment') return tx;

  const cycleMonth = tx.appliesToDate ? tx.appliesToDate.slice(0, 7) : tx.date.slice(0, 7);
  const matched = findUnambiguousBillMatchForTx(tx, getActiveRecurringBills(recurringBills), cycleMonth, schedules);
  if (!matched) return tx;

  return {
    ...tx,
    appliesToDate: tx.appliesToDate ?? matched.dueDate,
    memo: tx.memo ? `${tx.memo} [bill:${matched.bill.id}]` : `[bill:${matched.bill.id}]`,
  };
}

function pushBucket(map: Map<string, LedgerTransaction[]>, key: string, tx: LedgerTransaction): void {
  const bucket = map.get(key);
  if (bucket) {
    bucket.push(tx);
  } else {
    map.set(key, [tx]);
  }
}

export function buildTransactionObligationIndex(
  transactions: readonly LedgerTransaction[],
  recurringBills?: readonly RecurringBill[],
  schedules?: ObligationSchedules,
): TransactionObligationIndex {
  const len = transactions.length;
  const first = len > 0 ? transactions[0] : undefined;
  const last = len > 0 ? transactions[len - 1] : undefined;
  if (!recurringBills && !schedules) {
    const cached = obligationIndexCache.get(transactions);
    if (cached && cached.length === len && cached.firstTx === first && cached.lastTx === last) {
      return cached;
    }
  }

  const byMonthAndAccount = new Map<string, LedgerTransaction[]>();
  const byMonthAndBillId = new Map<string, LedgerTransaction[]>();
  const unlinkedCandidates: { tx: LedgerTransaction; cycleMonth: string }[] = [];

  for (let i = 0; i < len; i += 1) {
    const tx = transactions[i];
    if (tx.deletedAt !== null) continue;
    const cycleMonth = (getTransactionCycleDate(tx) ?? tx.date).slice(0, 7);
    if (tx.accountId) {
      pushBucket(byMonthAndAccount, `${cycleMonth}|${tx.accountId}`, tx);
    }
    const txBillIdFromId = extractBillIdFromTxId(tx.id);
    if (txBillIdFromId) {
      pushBucket(byMonthAndBillId, `${cycleMonth}|${txBillIdFromId}`, tx);
    }
    let hasMemoBill = false;
    if (tx.memo && tx.memo.includes('bill:')) {
      const memoBillIds = extractBillIdsFromMemo(tx.memo);
      hasMemoBill = memoBillIds.size > 0;
      for (const memoBillId of memoBillIds) {
        if (memoBillId !== txBillIdFromId) {
          pushBucket(byMonthAndBillId, `${cycleMonth}|${memoBillId}`, tx);
        }
      }
    }
    if (recurringBills && !tx.isPending && !txBillIdFromId && !hasMemoBill && !(tx.accountId && tx.category === 'payment')) {
      unlinkedCandidates.push({ tx, cycleMonth });
    }
  }

  let implicitBillByTx: Map<LedgerTransaction, string> | undefined;
  if (recurringBills && unlinkedCandidates.length > 0) {
    const activeBills = getActiveRecurringBills(recurringBills);
    const claimedByMonth = new Map<string, Set<string>>();
    implicitBillByTx = new Map();
    for (const { tx, cycleMonth } of unlinkedCandidates) {
      let claimed = claimedByMonth.get(cycleMonth);
      if (!claimed) {
        claimed = new Set<string>();
        for (const bill of activeBills) {
          if (byMonthAndBillId.has(`${cycleMonth}|${bill.id}`)) {
            claimed.add(bill.id);
          }
        }
        claimedByMonth.set(cycleMonth, claimed);
      }
      const matched = findUnambiguousBillMatchForTx(tx, activeBills, cycleMonth, schedules, claimed);
      if (matched) {
        claimed.add(matched.bill.id);
        implicitBillByTx.set(tx, matched.bill.id);
        pushBucket(byMonthAndBillId, `${cycleMonth}|${matched.bill.id}`, tx);
      }
    }
  }

  const index: TransactionObligationIndex = {
    length: len,
    firstTx: first,
    lastTx: last,
    byMonthAndAccount,
    byMonthAndBillId,
    implicitBillByTx,
  };
  if (!recurringBills && !schedules) {
    obligationIndexCache.set(transactions, index);
  }
  return index;
}

function getCandidateTransactionsForObligation(
  index: TransactionObligationIndex,
  target: PaymentObligation,
): readonly LedgerTransaction[] {
  const targetCycleMonth = target.dueCycleMonth || target.dueDate.slice(0, 7);

  if (target.kind === 'bill') {
    if (!target.billId) return EMPTY_TX_LIST;
    const billMatches = index.byMonthAndBillId.get(`${targetCycleMonth}|${target.billId}`);
    const linkedMatches = target.linkedDebtId
      ? index.byMonthAndAccount.get(`${targetCycleMonth}|${target.linkedDebtId}`)
      : undefined;
    if (!linkedMatches || linkedMatches.length === 0) {
      return billMatches ?? EMPTY_TX_LIST;
    }
    if (!billMatches || billMatches.length === 0) {
      return linkedMatches;
    }
    const deduped = new Set<LedgerTransaction>(billMatches);
    for (let i = 0; i < linkedMatches.length; i += 1) {
      deduped.add(linkedMatches[i]);
    }
    return [...deduped];
  }

  const accountMatches = target.accountId
    ? index.byMonthAndAccount.get(`${targetCycleMonth}|${target.accountId}`)
    : undefined;
  const historicalBillIds = target.historicalBillIds;
  if (!historicalBillIds || historicalBillIds.length === 0) {
    return accountMatches ?? EMPTY_TX_LIST;
  }

  let singleList: readonly LedgerTransaction[] | undefined = accountMatches && accountMatches.length > 0 ? accountMatches : undefined;
  let deduped: Set<LedgerTransaction> | null = null;

  for (let i = 0; i < historicalBillIds.length; i += 1) {
    const histMatches = index.byMonthAndBillId.get(`${targetCycleMonth}|${historicalBillIds[i]}`);
    if (!histMatches || histMatches.length === 0) continue;
    if (!singleList && !deduped) {
      singleList = histMatches;
    } else {
      if (!deduped) {
        deduped = new Set<LedgerTransaction>(singleList);
      }
      for (let j = 0; j < histMatches.length; j += 1) {
        deduped.add(histMatches[j]);
      }
    }
  }

  if (deduped) return [...deduped];
  return singleList ?? EMPTY_TX_LIST;
}

/**
 * Strict obligation identity matching.
 * Checks both account ID / bill ID and due cycle, preventing one payment from settling unrelated debts/bills.
 * Distinguishes the actual payment date from the intended due cycle.
 */
export function paymentMatchesObligation(
  tx: LedgerTransaction,
  target: PaymentObligation,
  includePending = false,
  implicitBillId?: string | null,
): boolean {
  if (tx.deletedAt !== null) return false;
  if (!includePending && tx.isPending) return false;

  // Strict currency matching: unlike currencies cannot settle an obligation
  if (target.requiredAmount && tx.amount.currency !== target.requiredAmount.currency) {
    return false;
  }

  const targetCycleMonth = target.dueCycleMonth || target.dueDate.slice(0, 7);
  const txBillIdFromId = extractBillIdFromTxId(tx.id);
  const memoBillIds = extractBillIdsFromMemo(tx.memo);
  const historicalBillIds = target.historicalBillIds ?? [];
  const matchedHistoricalBillAlias = target.kind === 'debt' && historicalBillIds.length > 0 && (
    (txBillIdFromId !== null && historicalBillIds.includes(txBillIdFromId)) ||
    [...memoBillIds].some(id => historicalBillIds.includes(id))
  );

  // Each debt has one minimum per cycle month. A due-day edit keeps that cycle's identity.
  // Explicit bill dates retain their existing exact occurrence checks.
  const pairedLoanPayment = target.kind === 'bill' && Boolean(target.linkedDebtId && tx.accountId === target.linkedDebtId && tx.category === 'payment');
  const assignedCycleDate = getTransactionCycleDate(tx);
  if ((assignedCycleDate ?? tx.date).slice(0, 7) !== targetCycleMonth) return false;
  if (target.kind === 'bill' && !pairedLoanPayment && assignedCycleDate?.length === 10 && assignedCycleDate !== target.dueDate) {
    return false;
  }

  // Identity matching:
  if (target.kind === 'bill') {
    if (!target.billId) return false;
    if (pairedLoanPayment) return true;

    // Check durable explicit bill link:
    // A transaction explicitly links to a bill if:
    // 1) tx.id starts with `bill:${target.billId}:` or equals `bill:${target.billId}`
    // 2) OR tx.memo explicitly references `[bill:${target.billId}]` or `bill:${target.billId}`
    const isExplicitBillId = txBillIdFromId === target.billId;
    const isExplicitMemo = memoBillIds.has(target.billId);
    const isImplicitMatch = !isExplicitBillId && !isExplicitMemo && implicitBillId === target.billId;

    // Per Finding 1 & P0-A: Require durable explicit bill/obligation identity unless 1-to-1 implicit match is supplied.
    if (!isExplicitBillId && !isExplicitMemo && !isImplicitMatch) {
      return false;
    }

    // Per Finding 2 & P0-A: Enforce correct account or debit association and expected merchant/debit category
    if (target.accountId) {
      // Credit card bill: MUST be on the target credit account
      if (tx.accountId !== target.accountId) return false;
      // Credit card bill: MUST be a merchant charge on the card, NEVER a debt repayment (category: 'payment')
      if (tx.category === 'payment') return false;
      if (isImplicitMatch && NON_BILL_OUTFLOW_CATEGORIES.has(tx.category)) return false;
    } else {
      // Debit/checking bill: must have accountId === null
      if (tx.accountId !== null) return false;
      // Explicit debit bill must be a debit cashflow (debit_bill or payment); implicit match allows any non-refund outflow
      if (isImplicitMatch) {
        if (NON_BILL_OUTFLOW_CATEGORIES.has(tx.category)) return false;
      } else if (tx.category !== 'debit_bill' && tx.category !== 'payment') {
        return false;
      }
    }

    // Per Finding 3: Exact cycle matching in tx.id
    if (isExplicitBillId) {
      const idParts = tx.id.split(':');
      if (idParts.length >= 3) {
        const idCycle = idParts[2];
        if (idCycle.length === 10) {
          // YYYY-MM-DD format
          if (idCycle !== target.dueDate) return false;
        } else if (idCycle.length === 7) {
          // YYYY-MM format
          if (idCycle !== targetCycleMonth) return false;
        }
      }
    }

    return true;
  }

  // Debt payment obligation:
  const hasBillReference = txBillIdFromId !== null || memoBillIds.size > 0;
  if (hasBillReference) {
    if (!matchedHistoricalBillAlias) return false;
    if (txBillIdFromId !== null && !historicalBillIds.includes(txBillIdFromId)) return false;
    for (const memoBillId of memoBillIds) {
      if (!historicalBillIds.includes(memoBillId)) return false;
    }
    if (tx.category !== 'payment' && tx.category !== 'debit_bill') return false;
    if (tx.accountId !== null && tx.accountId !== target.accountId) return false;
    if (tx.category === 'debit_bill' && tx.accountId !== null) return false;
    if (txBillIdFromId !== null) {
      const idParts = tx.id.split(':');
      if (idParts.length >= 3) {
        const idCycle = idParts[2];
        if (idCycle.length === 10 && idCycle.slice(0, 7) !== targetCycleMonth) return false;
        if (idCycle.length === 7 && idCycle !== targetCycleMonth) return false;
      }
    }
    return true;
  }

  // Must be category 'payment' on the matching debt account.
  // Merchant refunds (category: 'refund') do NOT settle or reverse payment obligations.
  if (!target.accountId || tx.accountId !== target.accountId) return false;
  if (tx.category !== 'payment') return false;

  return true;
}

/**
 * Calculate multi-payment matching and satisfaction status for an obligation.
 * Correctly accounts for partial payments, multiple payments, advance payments, late payments, and extra payments.
 */
export function matchPaymentsToObligation(
  obligation: PaymentObligation,
  transactions: readonly LedgerTransaction[],
  options?: { includePending?: boolean; currencyCode?: string; implicitBillByTx?: ReadonlyMap<LedgerTransaction, string> },
): ObligationMatchResult {
  const currency = options?.currencyCode ?? obligation.requiredAmount?.currency ?? 'USD';
  const includePending = options?.includePending ?? false;
  const implicitBillByTx = options?.implicitBillByTx;

  const matchedTransactions = transactions.filter(tx =>
    paymentMatchesObligation(tx, obligation, includePending, implicitBillByTx?.get(tx) ?? null)
  );

  let totalPaidMinor = 0;
  let hasAdvancePayment = false;
  let hasLatePayment = false;

  for (const tx of matchedTransactions) {
    totalPaidMinor += tx.amount.minorUnits;

    if (tx.date < obligation.dueDate && getTransactionCycleDate(tx)) {
      hasAdvancePayment = true;
    }
    if (tx.date > obligation.dueDate) {
      hasLatePayment = true;
    }
  }

  const safeTotalPaidMinor = Math.max(0, totalPaidMinor);
  const requiredMinor = obligation.requiredAmount?.minorUnits ?? 0;
  const remainingMinor = Math.max(0, requiredMinor - safeTotalPaidMinor);
  const extraMinor = Math.max(0, safeTotalPaidMinor - requiredMinor);

  const isSatisfied = safeTotalPaidMinor >= requiredMinor;
  const isPartiallyPaid = safeTotalPaidMinor > 0 && safeTotalPaidMinor < requiredMinor;

  return {
    obligation,
    matchedTransactions,
    totalPaid: makeMoney(currency, safeTotalPaidMinor),
    remainingAmount: makeMoney(currency, remainingMinor),
    isSatisfied,
    isPartiallyPaid,
    hasAdvancePayment,
    hasLatePayment,
    extraAmount: makeMoney(currency, extraMinor),
  };
}

function getObligationPaymentStateWithCandidates(
  obligation: PaymentObligation,
  candidates: readonly LedgerTransaction[],
  currencyCode?: string,
  implicitBillByTx?: ReadonlyMap<LedgerTransaction, string>,
): ObligationPaymentState {
  const confirmedMatch = matchPaymentsToObligation(obligation, candidates, {
    currencyCode,
    includePending: false,
    implicitBillByTx,
  });
  const withPendingMatch = matchPaymentsToObligation(obligation, candidates, {
    currencyCode,
    includePending: true,
    implicitBillByTx,
  });
  const pendingMinor = Math.max(0, withPendingMatch.totalPaid.minorUnits - confirmedMatch.totalPaid.minorUnits);
  const pendingAmount = makeMoney(currencyCode ?? obligation.requiredAmount?.currency ?? 'USD', pendingMinor);
  const status: ObligationSettlementStatus = confirmedMatch.isSatisfied
    ? 'paid'
    : pendingMinor > 0
      ? 'pending_confirmation'
      : confirmedMatch.isPartiallyPaid
        ? 'partially_paid'
        : 'unpaid';

  return { status, confirmedMatch, withPendingMatch, pendingAmount };
}

/**
 * Shared settlement view for Home, Budget and Transactions. Pending transactions
 * remain excluded from confirmed paid totals, but prevent another payment from
 * being recorded while their confirmation is unresolved.
 */
export function getObligationPaymentState(
  obligation: PaymentObligation,
  transactions: readonly LedgerTransaction[],
  currencyCode?: string,
): ObligationPaymentState {
  const index = buildTransactionObligationIndex(transactions);
  const candidates = getCandidateTransactionsForObligation(index, obligation);
  return getObligationPaymentStateWithCandidates(obligation, candidates, currencyCode);
}

/** Paid markers for a selected month, including acknowledged cycles omitted from Scheduled. */
export function getPaidMonthlyObligationKeys({
  month,
  debts,
  recurringBills,
  transactions,
  currencyCode,
  schedules,
  historicalBillIdsByDebtId,
}: {
  month: string;
  debts: readonly DebtItem[];
  recurringBills: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  currencyCode: string;
  schedules?: ObligationSchedules;
  historicalBillIdsByDebtId: Readonly<Record<string, readonly string[]>>;
}): ReadonlySet<ObligationScheduleKey> {
  const paid = new Set<ObligationScheduleKey>();
  const index = buildTransactionObligationIndex(transactions, recurringBills, schedules);
  const scale = getCurrency(currencyCode).scale;

  const check = (
    key: ObligationScheduleKey,
    obligation: PaymentObligation,
    cycle: ReturnType<typeof getObligationCycle>,
  ) => {
    if (cycle?.acknowledgedPaid || (
      (obligation.requiredAmount?.minorUnits ?? 0) > 0 &&
      matchPaymentsToObligation(obligation, getCandidateTransactionsForObligation(index, obligation), {
        currencyCode,
        implicitBillByTx: index.implicitBillByTx,
      }).isSatisfied
    )) {
      paid.add(key);
    }
  };

  for (const bill of recurringBills) {
    const key = obligationScheduleKey('bill', bill.id);
    const schedule = schedules?.[key];
    const cycle = schedule ? getObligationCycle(schedule, month) : null;
    if (schedule && !cycle) continue;
    check(key, {
      id: bill.id, kind: 'bill', bill, billId: bill.id, accountId: bill.creditAccountId,
      dueDate: cycle?.dueDate ?? resolveRecurringBillDate(month, bill.dueDay),
      dueCycleMonth: month, requiredAmount: cycle?.amount ?? bill.amount,
    }, cycle);
  }

  for (const debt of debts) {
    const key = obligationScheduleKey('debt', debt.id);
    const historicalBillIds = historicalBillIdsByDebtId[debt.id] ?? [];
    const schedule = resolveEffectiveDebtSchedule(schedules, debt.id, historicalBillIds);
    const cycle = schedule ? getObligationCycle(schedule, month) : null;
    if (schedule && !cycle) continue;
    const dueDate = cycle?.dueDate ?? (debt.dueDay == null ? null : resolveRecurringBillDate(month, debt.dueDay));
    if (!dueDate) continue;
    check(key, {
      id: `minimum:${debt.id}`, kind: 'debt', debt, accountId: debt.id, historicalBillIds,
      dueDate,
      dueCycleMonth: month, requiredAmount: cycle?.amount ?? makeMoney(currencyCode, Math.round(debt.minimumPayment * 10 ** scale)),
    }, cycle);
  }

  return paid;
}

/**
 * Find candidate unassigned or unmatched payments in the ledger that can be linked to an obligation.
 */
export function findUnassignedPaymentsForObligation(
  obligation: PaymentObligation,
  transactions: readonly LedgerTransaction[],
): LedgerTransaction[] {
  const targetName = obligation.name?.toLowerCase().trim() ?? '';
  const obligationCurrency = obligation.requiredAmount?.currency;
  const targetCycleMonth = obligation.dueCycleMonth || obligation.dueDate.slice(0, 7);
  const historicalBillIds = obligation.historicalBillIds ?? [];
  const allowedBillIds = new Set<string>(
    obligation.billId ? [obligation.billId, ...historicalBillIds] : historicalBillIds,
  );

  return transactions.filter(tx => {
    if (tx.deletedAt !== null || tx.isPending) return false;
    // Strict currency matching: cannot assign a transaction of different currency
    if (obligationCurrency && tx.amount.currency !== obligationCurrency) return false;

    // Keep assigned transactions on their own cycle, and hide already counted payments.
    const assignedCycleDate = getTransactionCycleDate(tx);
    if (assignedCycleDate && assignedCycleDate.slice(0, 7) !== targetCycleMonth) return false;
    if (assignedCycleDate === obligation.dueDate || paymentMatchesObligation(tx, obligation)) return false;

    // Don't show transactions that specifically belong to another bill via ID or memo tag
    if (tx.id.startsWith('bill:')) {
      const idBillId = extractBillIdFromTxId(tx.id);
      if (!idBillId || !allowedBillIds.has(idBillId)) {
        return false;
      }
    }
    const memoBillIds = extractBillIdsFromMemo(tx.memo);
    for (const memoBillId of memoBillIds) {
      if (!allowedBillIds.has(memoBillId)) {
        return false;
      }
    }

    if (obligation.kind === 'bill' && obligation.linkedDebtId && tx.accountId === obligation.linkedDebtId && tx.category === 'payment') {
      return true;
    }

    if (obligation.kind === 'debt') {
      if (historicalBillIds.length > 0) {
        const idBillId = extractBillIdFromTxId(tx.id);
        const isHistBillTx = historicalBillIds.some(histId => idBillId === histId || memoBillIds.has(histId));
        if (isHistBillTx && (tx.accountId === null || tx.accountId === obligation.accountId) && (tx.category === 'payment' || tx.category === 'debit_bill')) {
          return !assignedCycleDate;
        }
      }
      // Must be a payment
      if (tx.category !== 'payment') return false;
      // A same-account payment from another posting month can still be matched explicitly.
      if (obligation.accountId && tx.accountId === obligation.accountId) {
        return !assignedCycleDate;
      }
      return !tx.accountId && Boolean(targetName && tx.payee.toLowerCase().includes(targetName));
    }

    // Recurring bill
    const matchesPayeeOrMemo = Boolean(
      targetName &&
        (tx.payee.toLowerCase().includes(targetName) ||
          Boolean(tx.memo && tx.memo.toLowerCase().includes(targetName))),
    );
    const matchesAmountInMonth = Boolean(
      obligation.requiredAmount &&
        tx.amount.minorUnits === obligation.requiredAmount.minorUnits &&
        tx.date.slice(0, 7) === targetCycleMonth,
    );

    if (obligation.accountId) {
      // Credit card bill: MUST be a non-payment row on the card
      if (tx.category === 'payment') return false;
      return (
        tx.accountId === obligation.accountId &&
        (matchesPayeeOrMemo || matchesAmountInMonth)
      );
    }

    // Debit bill: unassigned debit row matching bill name/memo or exact same-month bill/payment amount
    return (
      tx.accountId === null &&
      (matchesPayeeOrMemo || (matchesAmountInMonth && (tx.category === 'debit_bill' || tx.category === 'payment')))
    );
  });
}

function effectiveDebtStartDate(
  debt: DebtItem,
  historicalBillIds: readonly string[],
  recurringBills: readonly RecurringBill[],
  asOfDate: DateOnly,
): string {
  const candidates = [debt.createdAt, debt.updatedAt]
    .concat(
      recurringBills
        .filter(bill => historicalBillIds.includes(bill.id))
        .map(bill => bill.createdAt),
    )
    .map(value => (value ? value.slice(0, 10) : ''))
    .filter(dateOnly => /^\d{4}-\d{2}-\d{2}$/.test(dateOnly));
  if (candidates.length === 0) return asOfDate;
  return candidates.sort()[0];
}

/**
 * Return all valid calendar months (YYYY-MM) from creation month up to current month.
 * Avoids phantom cycles before creation date or arbitrary 24-month limits.
 */
export function getValidPastDueCycleMonths(
  creationDateStr: string | null | undefined,
  currentMonthStr: string,
): string[] {
  const rawCreationMonth = creationDateStr ? creationDateStr.slice(0, 7) : currentMonthStr;
  const startMonth = rawCreationMonth <= currentMonthStr ? rawCreationMonth : currentMonthStr;
  const months: string[] = [];
  let cur = startMonth;
  // Safety guard against corrupted years (up to 1200 months / 100 years, no arbitrary 24-month cutoff)
  let maxCycles = 1200;
  while (cur <= currentMonthStr && maxCycles > 0) {
    months.push(cur);
    if (cur === currentMonthStr) break;
    cur = getNextMonthString(cur);
    maxCycles--;
  }
  return months;
}

/**
 * Centralized, shared past-due obligation engine for all screens (Home, Budget, etc.).
 * Scans all historical due cycles since creation date and current-month overdue cycles (< asOfDate).
 * Guarantees Home and Budget always agree on overdue items, counts, and amounts.
 */
export function calculateOverdueObligations(params: {
  debts: readonly DebtItem[];
  recurringBills: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  asOfDate: DateOnly; // today in household timezone
  currencyCode: string;
  schedules?: ObligationSchedules;
  loanBillPairs?: Readonly<Record<string, string>>;
  excludedBillIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
}): readonly OverdueObligationItem[] {
  const {
    debts,
    recurringBills,
    transactions,
    asOfDate,
    currencyCode,
    schedules,
    loanBillPairs = {},
    excludedBillIds = [],
    historicalBillIdsByDebtId = {},
  } = params;
  const txIndex = buildTransactionObligationIndex(transactions, recurringBills, schedules);
  const excludedBills = new Set(excludedBillIds);
  const linkedBillToDebt = new Map(Object.entries(loanBillPairs).map(([debtId, billId]) => [billId, debtId]));
  const currentMonthStr = asOfDate.slice(0, 7);
  const currencyScale = getCurrency(currencyCode).scale;
  const overdueItems: OverdueObligationItem[] = [];

  // 1. Recurring Bills
  for (const bill of getActiveRecurringBills(recurringBills)) {
    if (excludedBills.has(bill.id)) continue;
    // Don't create cycles before bill creation or if creation is future-dated
    const billCreationDate = bill.createdAt || asOfDate;
    const billCreationDateOnly = billCreationDate.slice(0, 10);
    if (billCreationDateOnly > asOfDate) continue;

    const schedule = schedules?.[obligationScheduleKey('bill', bill.id)];
    const validMonths = getValidPastDueCycleMonths(schedule?.firstDueDate ?? billCreationDate, currentMonthStr);
    const linkedDebtId = linkedBillToDebt.get(bill.id);
    for (const mStr of validMonths) {
      const cycle = schedule ? getObligationCycle(schedule, mStr) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const cycleDueDate = cycle?.dueDate ?? resolveRecurringBillDate(mStr, bill.dueDay);
      const requiredAmount = cycle?.amount ?? bill.amount;
      if (cycleDueDate < billCreationDateOnly) continue;
      // Overdue means cycle due date is strictly in the past relative to asOfDate
      if (cycleDueDate < asOfDate) {
        const obligation: PaymentObligation = {
          id: bill.id,
          kind: 'bill',
          name: bill.name,
          dueDate: cycleDueDate,
          dueCycleMonth: mStr,
          requiredAmount,
          accountId: bill.creditAccountId,
          billId: bill.id,
          linkedDebtId,
          bill,
        };
        const state = getObligationPaymentStateWithCandidates(
          obligation,
          getCandidateTransactionsForObligation(txIndex, obligation),
          currencyCode,
          txIndex.implicitBillByTx,
        );
        const match = state.confirmedMatch;
        if (!match.isSatisfied) {
          overdueItems.push({
            id: `${bill.id}:${cycleDueDate}`,
            kind: 'bill',
            name: bill.name,
            dueDate: cycleDueDate,
            dueCycleMonth: mStr,
            requiredAmount,
            remainingAmount: match.remainingAmount,
            totalPaid: match.totalPaid,
            isPartiallyPaid: match.isPartiallyPaid,
            isSatisfied: false,
            settlementStatus: state.status,
            pendingAmount: state.pendingAmount,
            bill,
            match,
            matchResult: match,
          });
        }
      }
    }
  }

  // 2. Active Debts (Credit cards, loans with positive balance, minimum payment, and due day)
  for (const debt of debts) {
    if (loanBillPairs[debt.id]) continue;
    const historicalBillIds = historicalBillIdsByDebtId[debt.id] ?? [];
    const schedule = resolveEffectiveDebtSchedule(schedules, debt.id, historicalBillIds);
    if (debt.balance <= 0 || debt.dueDay == null || (!schedule && debt.minimumPayment <= 0)) continue;
    // Use earliest verified debt or linked bill creation date; fall back to asOfDate
    const debtCreationDate = effectiveDebtStartDate(debt, historicalBillIds, recurringBills, asOfDate);
    if (debtCreationDate > asOfDate) continue;

    const requiredMoney = makeMoney(currencyCode, Math.round(debt.minimumPayment * 10 ** currencyScale));
    const validMonths = getValidPastDueCycleMonths(schedule?.firstDueDate ?? debtCreationDate, currentMonthStr);

    for (const mStr of validMonths) {
      const cycle = schedule ? getObligationCycle(schedule, mStr) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const cycleDueDate = cycle?.dueDate ?? resolveRecurringBillDate(mStr, debt.dueDay!);
      const cycleAmount = cycle?.amount ?? requiredMoney;
      if (cycleDueDate < debtCreationDate || cycleAmount.minorUnits <= 0) continue;
      if (cycleDueDate < asOfDate) {
        const obligation: PaymentObligation = {
          id: `minimum:${debt.id}`,
          kind: 'debt',
          name: `${debt.name} minimum`,
          dueDate: cycleDueDate,
          dueCycleMonth: mStr,
          requiredAmount: cycleAmount,
          accountId: debt.id,
          debt,
          historicalBillIds,
        };
        const state = getObligationPaymentStateWithCandidates(
          obligation,
          getCandidateTransactionsForObligation(txIndex, obligation),
          currencyCode,
          txIndex.implicitBillByTx,
        );
        const match = state.confirmedMatch;
        if (!match.isSatisfied) {
          overdueItems.push({
            id: `minimum:${debt.id}:${cycleDueDate}`,
            kind: 'debt',
            name: `${debt.name} minimum`,
            dueDate: cycleDueDate,
            dueCycleMonth: mStr,
            requiredAmount: cycleAmount,
            remainingAmount: match.remainingAmount,
            totalPaid: match.totalPaid,
            isPartiallyPaid: match.isPartiallyPaid,
            isSatisfied: false,
            settlementStatus: state.status,
            pendingAmount: state.pendingAmount,
            debt,
            match,
            matchResult: match,
          });
        }
      }
    }
  }

  // Sort by due date ascending (oldest past due first)
  return overdueItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export type ScheduledObligationRow = Readonly<{
  id: string; kind: PaymentObligationKind; name: string; dueDate: DateOnly; dueCycleMonth: string;
  requiredAmount: Money; bill?: RecurringBill; debt?: DebtItem; state: ObligationPaymentState;
}>;

/** Create only the ledger fields known for a minimum payment; loan allocations stay unknown. */
export function createDebtMinimumPaymentTransaction(params: {
  id: string; debt: DebtItem; today: DateOnly; dueDate: DateOnly; amount: Money; createdAt: string;
}): LedgerTransaction {
  return {
    id: params.id, accountId: params.debt.id, date: params.today, appliesToDate: params.dueDate,
    amount: params.amount, category: 'payment', payee: 'Payment',
    memo: `Minimum payment for ${params.dueDate}`, source: 'manual', reconciled: false,
    createdAt: params.createdAt, deletedAt: null,
  };
}

export function shiftMonthString(monthStr: string, offset: number): string {
  const [yearPart, monthPart] = monthStr.split('-').map(Number);
  const totalMonths = yearPart * 12 + (monthPart - 1) + offset;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function sortScheduledObligationRows(rows: readonly ScheduledObligationRow[]): {
  unpaid: ScheduledObligationRow[];
  paid: ScheduledObligationRow[];
  ordered: ScheduledObligationRow[];
} {
  const byDueDate = (a: ScheduledObligationRow, b: ScheduledObligationRow) =>
    a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const unpaid: ScheduledObligationRow[] = [];
  const paid: ScheduledObligationRow[] = [];
  for (const row of rows) {
    if (row.state.status === 'paid') paid.push(row);
    else unpaid.push(row);
  }
  unpaid.sort(byDueDate);
  paid.sort(byDueDate);
  return { unpaid, paid, ordered: [...unpaid, ...paid] };
}

/** Shared historical, current/next, and overdue obligation rows for Transactions → Scheduled. */
export function getScheduledObligationRows(params: {
  debts: readonly DebtItem[];
  recurringBills: readonly RecurringBill[];
  transactions: readonly LedgerTransaction[];
  asOfDate: DateOnly;
  currencyCode: string;
  schedules?: ObligationSchedules;
  loanBillPairs?: Readonly<Record<string, string>>;
  excludedBillIds?: readonly string[];
  historicalBillIdsByDebtId?: Readonly<Record<string, readonly string[]>>;
  pastMonths?: number;
}): ScheduledObligationRow[] {
  const {
    debts,
    recurringBills,
    transactions,
    asOfDate,
    currencyCode,
    schedules,
    loanBillPairs = {},
    excludedBillIds = [],
    historicalBillIdsByDebtId = {},
    pastMonths = 0,
  } = params;
  const txIndex = buildTransactionObligationIndex(transactions, recurringBills, schedules);
  const linkedBillToDebt = new Map(Object.entries(loanBillPairs).map(([debtId, billId]) => [billId, debtId]));
  const excludedBills = new Set(excludedBillIds);
  const currentMonth = asOfDate.slice(0, 7);
  const clampedPast = Math.max(0, Math.floor(pastMonths));
  const months: string[] = [];
  for (let offset = -clampedPast; offset < 12; offset += 1) {
    months.push(shiftMonthString(currentMonth, offset));
  }
  const rows = new Map<string, ScheduledObligationRow>();
  const add = (obligation: PaymentObligation, bill?: RecurringBill, debt?: DebtItem) => {
    const id = `${obligation.kind}:${obligation.id}:${obligation.dueDate}`;
    const state = getObligationPaymentStateWithCandidates(
      obligation,
      getCandidateTransactionsForObligation(txIndex, obligation),
      currencyCode,
      txIndex.implicitBillByTx,
    );
    rows.set(id, {
      id,
      kind: obligation.kind, name: obligation.name ?? '', dueDate: obligation.dueDate,
      dueCycleMonth: obligation.dueCycleMonth ?? obligation.dueDate.slice(0, 7),
      requiredAmount: obligation.requiredAmount ?? makeMoney(currencyCode, 0), bill, debt, state,
    });
  };

  // Keep historical arrears from the shared selector; the current cycle below
  // supplies the same due date when it is overdue, so the map prevents duplicates.
  for (const item of calculateOverdueObligations(params)) {
    const entityId = item.kind === 'debt' ? item.debt?.id ?? item.id.replace(/^minimum:/, '') : item.bill?.id ?? item.id.split(':')[0];
    const obligation: PaymentObligation = {
      id: item.kind === 'debt' ? `minimum:${entityId}` : entityId,
      kind: item.kind, name: item.name, dueDate: item.dueDate, dueCycleMonth: item.dueCycleMonth,
      requiredAmount: item.requiredAmount, accountId: item.debt?.id ?? item.bill?.creditAccountId,
      billId: item.bill?.id, bill: item.bill, debt: item.debt,
      linkedDebtId: item.kind === 'bill' ? linkedBillToDebt.get(entityId) : undefined,
      historicalBillIds: item.kind === 'debt' ? (historicalBillIdsByDebtId[entityId] ?? []) : undefined,
    };
    add(obligation, item.bill, item.debt);
  }

  for (const bill of getActiveRecurringBills(recurringBills)) {
    if (excludedBills.has(bill.id)) continue;
    const billStartDate = (bill.createdAt || asOfDate).slice(0, 10);
    if (billStartDate > asOfDate) continue;
    const schedule = schedules?.[obligationScheduleKey('bill', bill.id)];
    const linkedDebtId = linkedBillToDebt.get(bill.id);
    for (const month of months) {
      const cycle = schedule ? getObligationCycle(schedule, month) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const dueDate = cycle?.dueDate ?? resolveRecurringBillDate(month, bill.dueDay);
      if (dueDate < billStartDate) continue;
      const cycleBill = cycle ? { ...bill, amount: cycle.amount } : bill;
      add({ id: bill.id, kind: 'bill', name: bill.name, dueDate, dueCycleMonth: month,
        requiredAmount: cycleBill.amount, accountId: bill.creditAccountId, billId: bill.id,
        linkedDebtId, bill: cycleBill }, cycleBill);
    }
  }
  const scale = getCurrency(currencyCode).scale;
  for (const debt of debts) {
    if (loanBillPairs[debt.id]) continue;
    const historicalBillIds = historicalBillIdsByDebtId[debt.id] ?? [];
    const schedule = resolveEffectiveDebtSchedule(schedules, debt.id, historicalBillIds);
    if (debt.balance <= 0 || debt.dueDay == null || (!schedule && debt.minimumPayment <= 0)) continue;
    const debtStartDate = effectiveDebtStartDate(debt, historicalBillIds, recurringBills, asOfDate);
    if (debtStartDate > asOfDate) continue;
    for (const month of months) {
      const cycle = schedule ? getObligationCycle(schedule, month) : null;
      if (schedule && (!cycle || cycle.acknowledgedPaid)) continue;
      const dueDate = cycle?.dueDate ?? resolveRecurringBillDate(month, debt.dueDay);
      if (dueDate < debtStartDate) continue;
      const requiredAmount = cycle?.amount ?? makeMoney(currencyCode, Math.round(debt.minimumPayment * 10 ** scale));
      if (requiredAmount.minorUnits <= 0) continue;
      add({ id: `minimum:${debt.id}`, kind: 'debt', name: `${debt.name} minimum`, dueDate,
        dueCycleMonth: month, requiredAmount, accountId: debt.id, debt, historicalBillIds }, undefined, debt);
    }
  }
  return [...rows.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
}

