// @ts-ignore TS5097
import { calendarDaysBetween, parseDateOnly, type DateOnly } from './calendar.ts';
// @ts-ignore TS5097
import { parseBankCsv, resolveCsvRowCategory, type ParseBankCsvOptions } from './csv.ts';
// @ts-ignore TS5097
import { extractBillIdsFromMemo } from './bill-identity.ts';
// @ts-ignore TS5097
import { makeMoney, type Money } from './money.ts';
// @ts-ignore TS5097
import { type TransactionCategory, type LedgerTransaction } from './ledger.ts';
// @ts-ignore TS5097
import { type PendingCommand } from './pending-journal.ts';
// @ts-ignore TS5097
import { createChunkedStorage, type KeyValueStore } from '../secure-chunks.ts';
// @ts-ignore TS5097
import { parseOfx, type OfxRow } from './ofx.ts';

export type FitIdLeg = { originKey: string; exactFitId: string };
export type StatementAccount = { id: string; kind: 'cash' | 'credit_card' | 'debt'; chargesPositive?: boolean; fundingCashAccountId?: string };
export type StatementRow = { date: DateOnly; amount: Money; payee: string; memo?: string | null; account: StatementAccount; originKey?: string | null; exactFitId?: string | null; anchored?: boolean; isCorrection?: boolean; suggestedCategory?: TransactionCategory };
export type ReplayPayload = { accountId: string | null; cashAccountId?: string | null; toCashAccountId?: string | null; savingsGoalId?: string | null; date: string; appliesToDate?: string | null; amount: Money; category: TransactionCategory; payee: string; memo?: string | null; purchaseTag?: string | null; source?: string; reconciled?: boolean; principalMinorUnits?: number | null; interestMinorUnits?: number | null; escrowMinorUnits?: number | null; feeMinorUnits?: number | null; billId?: string | null };
export type ImportEntry = { transactionId: string; payload: ReplayPayload; fitIdLegs: readonly FitIdLeg[]; status: 'ready' | 'dispatched' | 'confirmed' | 'pending_journal' | 'needs_reconciliation' | 'replayable' };
export type ImportStateManifest = { fitIdProofs: Record<string, string>; activeBatch: { entries: readonly ImportEntry[] } | null };
export type ReviewReason = 'correction' | 'unanchored' | 'cash_transfer_pair' | 'card_payment_pair' | 'already_confirmed_linked_payment' | 'already_confirmed_standalone_debit' | 'ambiguous_pair' | 'fuzzy_match';
export type ImportReview = { row: StatementRow; partner?: StatementRow; reviewReason: ReviewReason; existingTransactionId?: string; fuzzyTag?: string; importAsSeparate: boolean; choices?: readonly ('card_only_payment' | 'skip')[] };
export type ImportPlan = { ready: StatementRow[]; review: ImportReview[]; duplicates: StatementRow[] };
const legKey = (leg: FitIdLeg) => `${leg.originKey}\0${leg.exactFitId}`;
export function statementLeg(row: StatementRow): FitIdLeg | null {
  return row.anchored && row.originKey && row.exactFitId && row.exactFitId.trim() ? { originKey: row.originKey, exactFitId: row.exactFitId } : null;
}
export async function parseStatement(format: 'csv' | 'ofx' | 'qfx', text: string, account: StatementAccount, currency: string, sha256Hex: (text: string) => Promise<string>, options?: ParseBankCsvOptions): Promise<StatementRow[]> {
  if (format === 'csv') return parseBankCsv(text, [], currency, options).map(row => {
    const convention = options?.chargesPositive ?? options?.mapping?.chargesPositive;
    if (convention === undefined) return { ...row, date: parseDateOnly(row.date), account };
    const charge = (row.amount.minorUnits > 0) === convention;
    return { ...row, amount: makeMoney(currency, (charge ? -1 : 1) * Math.abs(row.amount.minorUnits)), date: parseDateOnly(row.date), account: { ...account, chargesPositive: false } };
  });
  const statements = await parseOfx(text, currency, sha256Hex);
  if (statements.length !== 1) throw new Error('Select an account for each statement');
  return statements[0].rows.map((row: OfxRow) => ({ ...row, account }));
}
const days = (a: string, b: string) => Math.abs(calendarDaysBetween(parseDateOnly(a), parseDateOnly(b)));
const sameAmount = (a: Money, b: Money) => a.currency === b.currency && Math.abs(a.minorUnits) === Math.abs(b.minorUnits);
const pairable = (a: StatementRow, b: StatementRow) => a.account.id !== b.account.id && a.account.kind === 'cash' && a.amount.minorUnits < 0 && (b.account.kind === 'cash' || b.account.kind === 'credit_card') && b.amount.minorUnits > 0 && days(a.date, b.date) <= 3 && sameAmount(a.amount, b.amount);
const similar = (a: string, b: string) => { const x = a.trim().toLowerCase(), y = b.trim().toLowerCase(); return Boolean(x && y && (x.includes(y) || y.includes(x))); };
function statementRowCategory(row: StatementRow): TransactionCategory {
  if (row.account.kind === 'cash' && row.amount.minorUnits > 0) return 'cash_deposit';
  return resolveCsvRowCategory({ amount: row.amount, hasDebtAccount: row.account.kind !== 'cash', chargesPositive: row.account.chargesPositive ?? false, suggestedCategory: row.suggestedCategory });
}
function compatible(row: StatementRow, tx: LedgerTransaction): boolean {
  const category = statementRowCategory(row);
  return !tx.deletedAt && days(row.date, tx.date) <= 3 && sameAmount(row.amount, tx.amount) && (similar(row.payee, tx.payee) || (tx.category === category && (tx.accountId === row.account.id || tx.cashAccountId === row.account.id)));
}
function pendingRows(commands: readonly PendingCommand[]): LedgerTransaction[] {
  return commands.filter(c => !c.resolution).flatMap(c => c.members.filter(m => m.domain === 'transactions' && m.desired && typeof m.desired === 'object').map(m => m.desired as LedgerTransaction)).filter(tx => Boolean(tx.date && tx.amount && tx.category && tx.payee));
}
export function planStatementImport(rows: readonly StatementRow[], existing: readonly LedgerTransaction[], pending: readonly PendingCommand[], proofs: Readonly<Record<string, string>>, smartReconciliationEnabled: boolean, currentUserId?: string): ImportPlan {
  const result: ImportPlan = { ready: [], review: [], duplicates: [] }, candidates: StatementRow[] = [];
  const seenLegs = new Set<string>();
  for (const row of rows) {
    const leg = statementLeg(row);
    const key = leg ? legKey(leg) : null;
    if (key && seenLegs.has(key)) { result.duplicates.push(row); continue; }
    if (key) seenLegs.add(key);
    if (row.isCorrection) result.review.push({ row, reviewReason: 'correction', importAsSeparate: false });
    else if (row.anchored === false || ((row.originKey != null || row.exactFitId != null) && !leg)) result.review.push({ row, reviewReason: 'unanchored', importAsSeparate: false });
    else if (key && proofs[key]) result.duplicates.push(row);
    else candidates.push(row);
  }
  if (!smartReconciliationEnabled) { result.ready.push(...candidates); return result; }
  const used = new Set<StatementRow>(), usedTransactions = new Set<string>();
  for (const row of candidates) {
    if (used.has(row)) continue;
    const matches = candidates.filter(other => other !== row && (pairable(row, other) || pairable(other, row)));
    if (matches.length) {
      const partner = matches[0], reverse = candidates.filter(other => other !== partner && (pairable(partner, other) || pairable(other, partner)));
      if (matches.length !== 1 || reverse.length !== 1 || used.has(partner)) { result.review.push({ row, reviewReason: 'ambiguous_pair', importAsSeparate: false }); used.add(row); continue; }
      used.add(row); used.add(partner);
      const dest = row.amount.minorUnits > 0 ? row : partner;
      result.review.push({ row, partner, reviewReason: dest.account.kind === 'cash' ? 'cash_transfer_pair' : 'card_payment_pair', importAsSeparate: false }); continue;
    }
    if (row.account.kind === 'credit_card' && row.amount.minorUnits > 0) {
      const linked = existing.filter(tx => !tx.deletedAt && tx.category === 'payment' && tx.accountId === row.account.id && Boolean(row.account.fundingCashAccountId) && tx.cashAccountId === row.account.fundingCashAccountId && days(row.date, tx.date) <= 3 && sameAmount(row.amount, tx.amount));
      if (linked.length === 1) { result.review.push({ row, reviewReason: 'already_confirmed_linked_payment', existingTransactionId: linked[0].id, importAsSeparate: false }); continue; }
      if (linked.length > 1) { result.review.push({ row, reviewReason: 'ambiguous_pair', importAsSeparate: false }); continue; }
      const debits = existing.filter(tx => !tx.deletedAt && tx.category === 'debit_spending' && Boolean(row.account.fundingCashAccountId) && tx.cashAccountId === row.account.fundingCashAccountId && days(row.date, tx.date) <= 3 && sameAmount(row.amount, tx.amount) && similar(row.payee, tx.payee));
      if (debits.length === 1) { result.review.push({ row, reviewReason: 'already_confirmed_standalone_debit', existingTransactionId: debits[0].id, importAsSeparate: false, choices: ['card_only_payment', 'skip'] }); continue; }
      if (debits.length > 1) { result.review.push({ row, reviewReason: 'ambiguous_pair', importAsSeparate: false }); continue; }
    }
    const journal = pendingRows(pending), match = [...existing, ...journal].find(tx => !usedTransactions.has(tx.id) && compatible(row, tx));
    if (match) {
      usedTransactions.add(match.id);
      const partner = journal.includes(match) || (currentUserId && (match as LedgerTransaction & { userId?: string }).userId && (match as LedgerTransaction & { userId?: string }).userId !== currentUserId);
      result.review.push({ row, reviewReason: 'fuzzy_match', existingTransactionId: match.id, fuzzyTag: partner ? 'Check · Partner' : `Check · ${days(row.date, match.date)}d`, importAsSeparate: false });
    } else result.ready.push(row);
  }
  return result;
}


export function buildStatementPayload(row: StatementRow, bill?: { billId: string; accountId: string; cycleMonth: string; appliesToDate: string }): ReplayPayload {
  const category = statementRowCategory(row);
  const rawMemo = row.memo?.trim() || null;
  const memo = rawMemo && /^Auto-recorded recurring bill/i.test(rawMemo) ? null : rawMemo;
  const tags = extractBillIdsFromMemo(memo);
  const verifiedBill = bill && bill.billId && bill.accountId === row.account.id && bill.cycleMonth === row.date.slice(0, 7) && bill.appliesToDate.slice(0, 7) === bill.cycleMonth && [...tags].every(tag => tag === bill.billId) ? bill : undefined;
  return { accountId: row.account.kind === 'cash' ? null : row.account.id, cashAccountId: row.account.kind === 'cash' ? row.account.id : null, date: row.date, amount: makeMoney(row.amount.currency, Math.abs(row.amount.minorUnits)), category, payee: row.payee.trim(), memo, source: 'manual', reconciled: false, ...(verifiedBill ? { billId: verifiedBill.billId, appliesToDate: verifiedBill.appliesToDate } : {}) };
}
export function confirmPair(review: ImportReview, choice?: 'card_only_payment' | 'skip'): { payload: ReplayPayload | null; fitIdLegs: FitIdLeg[]; existingTransactionId?: string } {
  const row = review.row, legs = [row, ...(review.partner ? [review.partner] : [])].map(statementLeg).filter((leg): leg is FitIdLeg => leg !== null);
  if (review.reviewReason === 'already_confirmed_linked_payment') return { payload: null, fitIdLegs: legs, existingTransactionId: review.existingTransactionId };
  if (review.reviewReason === 'already_confirmed_standalone_debit') {
    if (choice === 'skip') return { payload: null, fitIdLegs: [] };
    if (choice !== 'card_only_payment') throw new Error('Explicit payment choice required');
    return { payload: { ...buildStatementPayload(row), category: 'payment', accountId: row.account.id, cashAccountId: null }, fitIdLegs: legs };
  }
  if (!review.partner || !['cash_transfer_pair', 'card_payment_pair'].includes(review.reviewReason)) throw new Error('Review is not a confirmable pair');
  const debit = row.amount.minorUnits < 0 ? row : review.partner, credit = debit === row ? review.partner : row;
  const base = buildStatementPayload(debit);
  return { payload: review.reviewReason === 'cash_transfer_pair' ? { ...base, category: 'transfer', accountId: null, cashAccountId: debit.account.id, toCashAccountId: credit.account.id } : { ...base, category: 'payment', accountId: credit.account.id, cashAccountId: debit.account.id }, fitIdLegs: legs };
}

type ActualReplay = Partial<ReplayPayload> & { id?: string; deletedAt?: string | null; principalAmount?: Money | null; interestAmount?: Money | null; escrowAmount?: Money | null; feeAmount?: Money | null };
const nullable = (v: unknown) => v == null || v === '' ? null : v;
const memoValue = (v: unknown) => typeof v === 'string' ? nullable(v.trim()) : nullable(v);
function allocation(row: ActualReplay, key: 'principal' | 'interest' | 'escrow' | 'fee'): unknown {
  const minor = (key + 'MinorUnits') as keyof ActualReplay, amount = (key + 'Amount') as keyof ActualReplay;
  if (row[minor] !== undefined) return nullable(row[minor]);
  const value = row[amount];
  return value && typeof value === 'object' && 'minorUnits' in value ? value.minorUnits : nullable(value);
}
/** Compare the full server replay identity; absent required server evidence never confirms. */
export function matchServerReplayPayload(expected: ReplayPayload, actual: ActualReplay): boolean {
  if (!actual || !Object.prototype.hasOwnProperty.call(actual, 'deletedAt') || actual.deletedAt !== null || !actual.amount || !Number.isSafeInteger(actual.amount.minorUnits) || !actual.amount.currency || !actual.date || !actual.category || typeof actual.payee !== 'string' || !Object.prototype.hasOwnProperty.call(actual, 'accountId')) return false;
  if (actual.date !== expected.date || actual.amount.minorUnits !== expected.amount.minorUnits || actual.amount.currency !== expected.amount.currency || actual.category !== expected.category || actual.payee.trim() !== expected.payee.trim()) return false;
  for (const key of ['accountId', 'cashAccountId', 'toCashAccountId', 'savingsGoalId', 'appliesToDate', 'purchaseTag', 'memo', 'source', 'reconciled'] as const) if (!Object.prototype.hasOwnProperty.call(actual, key)) return false;
  for (const key of ['principal', 'interest', 'escrow', 'fee'] as const) if (!Object.prototype.hasOwnProperty.call(actual, key + 'MinorUnits') && !Object.prototype.hasOwnProperty.call(actual, key + 'Amount')) return false;
  for (const key of ['accountId', 'cashAccountId', 'toCashAccountId', 'savingsGoalId', 'appliesToDate', 'purchaseTag'] as const) if (nullable(actual[key]) !== nullable(expected[key])) return false;
  if (memoValue(actual.memo) !== memoValue(expected.memo) || (actual.source || 'manual') !== (expected.source || 'manual') || (actual.reconciled ?? false) !== (expected.reconciled ?? false)) return false;
  for (const key of ['principal', 'interest', 'escrow', 'fee'] as const) if (allocation(actual, key) !== allocation(expected, key)) return false;
  if ((expected.billId != null || actual.billId != null) && nullable(expected.billId) !== nullable(actual.billId)) return false;
  return true;
}
export function reconcileImportManifestAfterCrash(manifest: ImportStateManifest, existingTransactions: readonly ActualReplay[], pendingJournal: readonly PendingCommand[]): ImportStateManifest {
  const proofs = { ...manifest.fitIdProofs };
  const entries = manifest.activeBatch?.entries.map(entry => {
    if (!['dispatched', 'pending_journal', 'replayable', 'needs_reconciliation'].includes(entry.status)) return entry;
    const existing = existingTransactions.find(row => row.id === entry.transactionId);
    if (existing && matchServerReplayPayload(entry.payload, existing)) {
      for (const leg of entry.fitIdLegs) proofs[legKey(leg)] = entry.transactionId;
      return { ...entry, status: 'confirmed' as const };
    }
    if (pendingJournal.some(command => !command.resolution && command.members.some(member => member.domain === 'transactions' && member.rowId === entry.transactionId))) return { ...entry, status: 'pending_journal' as const };
    return { ...entry, status: existing ? 'needs_reconciliation' as const : 'replayable' as const };
  });
  return { fitIdProofs: proofs, activeBatch: manifest.activeBatch && entries ? { ...manifest.activeBatch, entries } : null };
}
const importQueues = new WeakMap<KeyValueStore, Map<string, Promise<unknown>>>();
export function createImportStateStorage(store: KeyValueStore, userId: string, householdId: string, generation: () => string) {
  if (!userId || !householdId || userId.includes(':') || householdId.includes(':')) throw new Error('Invalid import scope');
  const storage = createChunkedStorage(store, generation), key = `import_state:${userId}:${householdId}`;
  let queues = importQueues.get(store);
  if (!queues) { queues = new Map(); importQueues.set(store, queues); }
  const queue = queues;
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = (queue.get(key) ?? Promise.resolve()).catch(() => undefined).then(operation);
    queue.set(key, next);
    void next.finally(() => { if (queue.get(key) === next) queue.delete(key); }).catch(() => undefined);
    return next;
  }
  return {
    load(): Promise<ImportStateManifest> { return serialize(async () => { const raw = await storage.getItem(key); return raw === null ? { fitIdProofs: {}, activeBatch: null } : JSON.parse(raw) as ImportStateManifest; }); },
    save(manifest: ImportStateManifest): Promise<void> { return serialize(async () => { await storage.setItem(key, JSON.stringify(manifest)); }); },
    prepareBatch(entries: readonly ImportEntry[]): Promise<void> { return serialize(async () => {
      const raw = await storage.getItem(key);
      const state: ImportStateManifest = raw === null ? { fitIdProofs: {}, activeBatch: null } : JSON.parse(raw);
      if (state.activeBatch) throw new Error('An import batch is already active');
      if (entries.some(entry => entry.status !== 'ready')) throw new Error('New batch entries must be ready');
      await storage.setItem(key, JSON.stringify({ ...state, activeBatch: { entries } }));
    }); },
    markDispatched(transactionId: string): Promise<ReplayPayload> { return serialize(async () => {
      const raw = await storage.getItem(key);
      if (raw === null) throw new Error('Import batch is missing');
      const state = JSON.parse(raw) as ImportStateManifest;
      const entry = state.activeBatch?.entries.find(item => item.transactionId === transactionId);
      if (!entry || entry.status !== 'ready') throw new Error('Import entry is not ready');
      const entries = state.activeBatch!.entries.map(item => item === entry ? { ...item, status: 'dispatched' as const } : item);
      await storage.setItem(key, JSON.stringify({ ...state, activeBatch: { entries } }));
      return JSON.parse(JSON.stringify(entry.payload)) as ReplayPayload;
    }); },
  };
}



