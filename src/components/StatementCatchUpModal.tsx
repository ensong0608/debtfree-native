import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Pressable, Text, TextInput, View, useNativeAppearance } from './NativeAppearance';
import { SheetFormHeader, SheetModal } from './SheetModal';
import { SelectDropdown } from './SelectDropdown';
import { useCapability } from '../entitlements';
import { createEncodedSecureStoreAdapter, getPendingFinanceOperations, loadAuthoritativeTransactionsForReplay } from '../finance-storage';
import { pickStatementFile } from '../statement-file-picker';
import { buildStatementPayload, confirmPair, createImportStateStorage, parseStatement, planStatementImport, reconcileImportManifestAfterCrash, statementLeg, type ImportEntry, type ImportPlan, type ImportStateManifest, type StatementAccount, type StatementRow } from '../finance/statement-import';
import { parseDateOnly } from '../finance/calendar';
import { moneyToMajor } from '../finance/money';
import { detectBankCsvFormat, parseBankCsv } from '../finance/csv';
import { loadSavedAccountCsvFormat, saveAccountCsvFormat, type CsvColumnMapping, type SavedAccountCsvFormat } from '../finance/payee-memory';
import type { LedgerTransaction } from '../finance/ledger';
import type { CashAccount } from '../finance/cash-accounts';
import type { DebtItem } from '../onboarding-domain';
import type { HouseholdContext } from '../household-context';

type Choice = 'separate' | 'pair' | 'bind' | 'card' | 'skip';
type Props = { visible: boolean; onClose: () => void; userId?: string; householdContext?: HouseholdContext; debts: DebtItem[]; cashAccounts: CashAccount[]; transactions: LedgerTransaction[]; currencyCode: string; onAddTransaction?: (tx: LedgerTransaction) => unknown };
const emptyManifest: ImportStateManifest = { fitIdProofs: {}, activeBatch: null };

export function StatementCatchUpModal({ visible, onClose, userId, householdContext, debts, cashAccounts, transactions, currencyCode, onAddTransaction }: Props) {
  const { palette } = useNativeAppearance();
  const smartReconciliationEnabled = useCapability('statement_catch_up');
  const [accountId, setAccountId] = useState('');
  const [fundingId, setFundingId] = useState('');
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [csv, setCsv] = useState('');
  const [layout, setLayout] = useState<SavedAccountCsvFormat | null>(null);
  const [savedLayout, setSavedLayout] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [stagedRows, setStagedRows] = useState<StatementRow[]>([]);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [manifest, setManifest] = useState<ImportStateManifest>(emptyManifest);
  const [offline, setOffline] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const storage = useMemo(() => userId && householdContext && userId === householdContext.userId ? createImportStateStorage(createEncodedSecureStoreAdapter(), userId, householdContext.householdId, () => Crypto.randomUUID()) : null, [userId, householdContext]);
  const accounts = useMemo(() => [...debts.map(debt => ({ id: debt.id, name: debt.name, kind: debt.category === 'Credit card' ? 'credit_card' as const : 'debt' as const })), ...cashAccounts.map(account => ({ id: account.id, name: account.name, kind: 'cash' as const }))], [debts, cashAccounts]);
  const selected = accounts.find(account => account.id === accountId);
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      setLayout(null); setSavedLayout(false);
      if (!csv.trim() || !selected) return;
      try {
        const saved = userId && householdContext && userId === householdContext.userId ? await loadSavedAccountCsvFormat(createEncodedSecureStoreAdapter(), { userId, householdId: householdContext.householdId, accountId: selected.id }) : null;
        if (!current) return;
        if (saved) { setLayout(saved); setSavedLayout(true); }
        else { const detected = detectBankCsvFormat(csv, { accountKind: selected.kind === 'cash' ? 'cash' : 'debt' }); setLayout({ mapping: detected.mapping, chargesPositive: detected.chargesPositive, formatLabel: detected.formatLabel }); }
      } catch { /* Incomplete pasted input is not yet a valid CSV. */ }
    });
    return () => { current = false; };
  }, [csv, selected, userId, householdContext]);
  const preview = useMemo(() => {
    if (!selected || !csv.trim()) return null;
    try {
      const activeLayout = layout ?? (() => {
        const auto = detectBankCsvFormat(csv, { accountKind: selected.kind === 'cash' ? 'cash' : 'debt' });
        return { mapping: auto.mapping, chargesPositive: auto.chargesPositive, formatLabel: auto.formatLabel };
      })();
      const detected = detectBankCsvFormat(csv, { accountKind: selected.kind === 'cash' ? 'cash' : 'debt', mapping: activeLayout.mapping, chargesPositive: activeLayout.chargesPositive });
      let count = 0;
      let parseError: string | null = null;
      try {
        count = parseBankCsv(csv, [], currencyCode, { mapping: activeLayout.mapping, chargesPositive: activeLayout.chargesPositive }).length;
      } catch (err) {
        parseError = err instanceof Error ? err.message : 'Unable to parse CSV rows with these columns.';
      }
      return { ...detected, count, parseError };
    } catch (err) {
      return {
        formatId: 'generic' as const,
        formatLabel: 'CSV',
        confidence: 'generic' as const,
        hasHeader: true,
        headers: [] as string[],
        mapping: layout?.mapping ?? {},
        chargesPositive: layout?.chargesPositive ?? true,
        sampleRows: [] as ReturnType<typeof detectBankCsvFormat>['sampleRows'],
        count: 0,
        parseError: err instanceof Error ? err.message : 'Unable to parse CSV input.',
      };
    }
  }, [csv, currencyCode, layout, selected]);
  const load = useCallback(async () => {
    if (!storage || !householdContext) { setError('Account unavailable'); return false; }
    setError(''); setOffline(false);
    try {
      let state = await storage.load();
      if (state.activeBatch) {
        const [readback, pending] = await Promise.all([loadAuthoritativeTransactionsForReplay(householdContext, state.activeBatch.entries.map(entry => entry.transactionId), currencyCode), getPendingFinanceOperations(householdContext)]);
        if (readback.authoritative === false) { setManifest(state); setOffline(true); return false; }
        state = reconcileImportManifestAfterCrash(state, readback.rows, pending);
        if (state.activeBatch?.entries.every(entry => entry.status === 'confirmed')) state = { ...state, activeBatch: null };
        await storage.save(state);
      }
      setManifest(state); return true;
    } catch { setError('Recovery unavailable'); setOffline(true); return false; }
  }, [storage, householdContext, currencyCode]);
  useEffect(() => { let current = true; if (visible) { void Promise.resolve().then(async () => { if (!current) return; setLoaded(false); setPlan(null); setStagedRows([]); setChoices({}); setCsv(''); setColumnsOpen(false); await load(); if (current) setLoaded(true); }); } return () => { current = false; }; }, [visible, load]);

  const parse = async (format: 'csv' | 'ofx' | 'qfx', text: string) => {
    if (!selected || !storage || !householdContext || offline || manifest.activeBatch) { setError('Select account'); return; }
    setBusy(true); setError('');
    try {
      const account: StatementAccount = { id: selected.id, kind: selected.kind, ...(selected.kind === 'credit_card' && fundingId ? { fundingCashAccountId: fundingId } : {}) };
      const [rows, pending, state] = await Promise.all([parseStatement(format, text, account, currencyCode, value => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value), format === 'csv' && layout ? { mapping: layout.mapping, chargesPositive: layout.chargesPositive } : undefined), getPendingFinanceOperations(householdContext), storage.load()]);
      if (state.activeBatch) { setManifest(state); setError('Resume import'); return; }
      if (format === 'csv' && layout && userId) await saveAccountCsvFormat(createEncodedSecureStoreAdapter(), { userId, householdId: householdContext.householdId, accountId: selected.id, ...layout });
      const combinedRows = [...stagedRows, ...rows];
      setStagedRows(combinedRows); setPlan(planStatementImport(combinedRows, transactions, pending, state.fitIdProofs, smartReconciliationEnabled, userId)); setChoices({});
      if (format === 'csv') { setCsv(''); setColumnsOpen(false); }
    } catch (err) { setError(err instanceof Error ? err.message : 'Parse failed'); }
    finally { setBusy(false); }
  };
  const runEntries = async (initial: ImportStateManifest) => {
    if (!storage || !onAddTransaction || !initial.activeBatch) return;
    let state = initial;
    for (const original of initial.activeBatch.entries) {
      if (original.status !== 'ready' && original.status !== 'replayable') continue;
      if (original.status === 'replayable') {
        state = { ...state, activeBatch: { entries: state.activeBatch!.entries.map(entry => entry.transactionId === original.transactionId ? { ...entry, status: 'ready' } : entry) } };
        await storage.save(state);
      }
      const payload = await storage.markDispatched(original.transactionId);
      state = await storage.load(); setManifest(state);
      const now = new Date().toISOString();
      const tx: LedgerTransaction = { id: original.transactionId, accountId: payload.accountId, cashAccountId: payload.cashAccountId, toCashAccountId: payload.toCashAccountId, savingsGoalId: payload.savingsGoalId, date: parseDateOnly(payload.date), appliesToDate: payload.appliesToDate ? parseDateOnly(payload.appliesToDate) : null, amount: payload.amount, category: payload.category, payee: payload.payee, memo: payload.memo ?? undefined, source: 'manual', reconciled: payload.reconciled ?? false, createdAt: now, deletedAt: null };
      const result = await onAddTransaction(tx) as { outcome?: string } | undefined;
      if (result?.outcome !== 'confirmed') { setError(result?.outcome === 'pending' ? 'Pending' : 'Needs Reconciliation'); await load(); return; }
      const proofs = { ...state.fitIdProofs };
      for (const leg of original.fitIdLegs) proofs[`${leg.originKey}\0${leg.exactFitId}`] = original.transactionId;
      state = { fitIdProofs: proofs, activeBatch: { entries: state.activeBatch!.entries.map(entry => entry.transactionId === original.transactionId ? { ...entry, status: 'confirmed' } : entry) } };
      if (state.activeBatch!.entries.every(entry => entry.status === 'confirmed')) state = { ...state, activeBatch: null };
      await storage.save(state); setManifest(state);
    }
    setPlan(null); setStagedRows([]); setCsv(''); setColumnsOpen(false);
  };
  const perform = async (resume: boolean) => {
    if (busyRef.current || !storage || !onAddTransaction || offline || !loaded) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      if (resume) { if (!await load()) return; const state = await storage.load(); if (state.activeBatch) await runEntries(state); return; }
      if (!plan || manifest.activeBatch) return;
      const entries: ImportEntry[] = plan.ready.map(row => ({ transactionId: Crypto.randomUUID(), payload: buildStatementPayload(row), fitIdLegs: [statementLeg(row)].filter((leg): leg is NonNullable<typeof leg> => leg !== null), status: 'ready' }));
      const proofs = { ...manifest.fitIdProofs };
      plan.review.forEach((review, index) => {
        const choice = choices[index];
        if (choice === 'separate') entries.push({ transactionId: Crypto.randomUUID(), payload: buildStatementPayload(review.row), fitIdLegs: [statementLeg(review.row)].filter((leg): leg is NonNullable<typeof leg> => leg !== null), status: 'ready' });
        else if (choice === 'pair' || choice === 'bind' || choice === 'card') {
          const result = confirmPair(review, choice === 'card' ? 'card_only_payment' : undefined);
          if (result.payload) entries.push({ transactionId: Crypto.randomUUID(), payload: result.payload, fitIdLegs: result.fitIdLegs, status: 'ready' });
          else if (result.existingTransactionId) for (const leg of result.fitIdLegs) proofs[`${leg.originKey}\0${leg.exactFitId}`] = result.existingTransactionId;
        }
      });
      const state = { ...manifest, fitIdProofs: proofs }; await storage.save(state); setManifest(state);
      if (entries.length) { await storage.prepareBatch(entries); await runEntries(await storage.load()); } else { setPlan(null); setStagedRows([]); setCsv(''); setColumnsOpen(false); }
    } catch { setError('Needs Reconciliation'); await load(); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const clearReconciledBatch = async () => {
    if (busyRef.current || !storage || !manifest.activeBatch) return;
    if (manifest.activeBatch.entries.some(entry => entry.status === 'dispatched' || entry.status === 'pending_journal')) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const next: ImportStateManifest = { ...manifest, activeBatch: null };
      await storage.save(next);
      setManifest(next);
    } catch { setError('Unable to clear'); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const button = (label: string, action: () => void, active = false, disabled = false) => <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected: active }} disabled={disabled} onPress={action} style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 24, borderWidth: 1, borderColor: palette.border, backgroundColor: active ? palette.tint : palette.surface, opacity: disabled ? 0.5 : 1 }}><Text style={{ color: palette.text, fontWeight: '600' }}>{label}</Text></Pressable>;
  const recovery = manifest.activeBatch?.entries ?? [];
  const canClearReconciled = recovery.some(entry => entry.status === 'needs_reconciliation') && !recovery.some(entry => entry.status === 'dispatched' || entry.status === 'pending_journal');
  return <SheetModal visible={visible} onClose={busy ? () => {} : onClose}>
    <SheetFormHeader title="Import Statement" onClose={busy ? () => {} : onClose} />
    {offline ? button('Offline · Retry', () => { void load(); }) : null}
    {error ? <Text style={{ color: palette.text }}>{error}</Text> : null}
    {recovery.filter(entry => entry.status === 'needs_reconciliation' || entry.status === 'pending_journal').map(entry => <Text key={entry.transactionId} style={{ color: palette.text }}>{entry.payload.payee} · {entry.status === 'pending_journal' ? 'Pending' : 'Needs Reconciliation'}</Text>)}
    {recovery.some(entry => entry.status === 'replayable' || entry.status === 'ready') ? button('Resume', () => { void perform(true); }, false, busy || offline) : null}
    {canClearReconciled ? button('Clear batch', () => { void clearReconciledBatch(); }, false, busy || offline) : null}
    {loaded && !manifest.activeBatch && !offline ? <View style={{ gap: 12 }}>
      <SelectDropdown label="Account" value={accountId} options={accounts.map(account => ({ value: account.id, label: account.name }))} onSelect={setAccountId} />
      {selected?.kind === 'credit_card' ? <SelectDropdown label="Funding (Optional)" value={fundingId} options={[{ value: '', label: 'None' }, ...cashAccounts.map(account => ({ value: account.id, label: account.name }))]} onSelect={setFundingId} /> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>{button('Pick File', () => { setMode('file'); void (async () => { try { const file = await pickStatementFile(); if (file?.format === 'csv') setCsv(file.text); else if (file) await parse(file.format, file.text); } catch (err) { setError(err instanceof Error ? err.message : 'File unavailable'); } })(); }, mode === 'file', busy || !selected)}{button('Paste CSV', () => setMode('paste'), mode === 'paste', busy)}</View>
      {mode === 'paste' ? <TextInput multiline value={csv} onChangeText={setCsv} accessibilityLabel="CSV" style={{ minHeight: 100, color: palette.text, borderWidth: 1, borderColor: palette.border, borderRadius: 10, padding: 10 }} /> : null}
      {preview ? <View style={{ gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface }}>
        <Text style={{ color: palette.text, fontWeight: '700' }}>{savedLayout && layout ? `Saved format for ${selected?.name}` : `${layout?.formatLabel ?? preview.formatLabel} · Auto-detected`}</Text>
        {preview.parseError ? <Text accessibilityRole="alert" style={{ color: '#E67362', fontWeight: '600' }}>{preview.parseError}</Text> : null}
        {preview.sampleRows.map(row => <View key={row.rowNumber} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={{ color: row.direction === 'charge' || row.direction === 'expense' ? '#E67362' : '#249D59', fontWeight: '700' }}>{row.direction[0].toUpperCase() + row.direction.slice(1)}</Text><Text style={{ color: palette.text, flex: 1 }}>{row.payee} · {row.date}</Text><Text style={{ color: palette.text }}>{row.normalizedAmount < 0 ? '−' : '+'}{Math.abs(row.normalizedAmount).toFixed(2)}</Text></View>)}
        {layout ? <View style={{ flexDirection: 'row', gap: 8 }}>{button('⇅ Flip + / −', () => setLayout({ ...layout, chargesPositive: !layout.chargesPositive }))}{button('Columns', () => setColumnsOpen(!columnsOpen), columnsOpen)}</View> : null}
        {layout && columnsOpen ? (['date', 'payee', 'amount', 'debit', 'credit'] as const).map(field => { const key = `${field}ColumnIndex` as keyof CsvColumnMapping; return <SelectDropdown key={field} label={field[0].toUpperCase() + field.slice(1)} value={String(layout.mapping[key] ?? -1)} options={[{ value: '-1', label: 'None' }, ...preview.headers.map((name, index) => ({ value: String(index), label: name }))]} onSelect={value => setLayout({ ...layout, mapping: { ...layout.mapping, [key]: Number(value), ...(field === 'debit' || field === 'credit' ? { amountColumnIndex: -1 } : field === 'amount' && Number(value) >= 0 ? { debitColumnIndex: -1, creditColumnIndex: -1 } : {}) } })} />; }) : null}
        {button(`Review ${preview.count} Rows & Save Layout`, () => { void parse('csv', csv); }, true, busy || !selected || preview.count === 0 || Boolean(preview.parseError))}
      </View> : null}
      {plan ? <View style={{ gap: 10 }}>
        <Text style={{ color: palette.text, fontWeight: '700' }}>Ready ({plan.ready.length})</Text>
        {plan.ready.map((row, index) => <Text key={index} style={{ color: palette.text }}>{row.date} · {row.payee} · {moneyToMajor(row.amount)}</Text>)}
        {plan.review.length ? <Text style={{ color: palette.text, fontWeight: '700' }}>Needs Review ({plan.review.length})</Text> : null}
        {plan.review.map((review, index) => <View key={index} style={{ gap: 5 }}><Text style={{ color: palette.text }}>{review.row.payee} · {review.fuzzyTag?.replace('�', '·') ?? review.reviewReason.replace(/_/g, ' ')}</Text><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{review.reviewReason === 'fuzzy_match' || review.reviewReason === 'unanchored' ? button('Import as separate', () => setChoices(prev => ({ ...prev, [index]: 'separate' })), choices[index] === 'separate') : null}{review.reviewReason === 'cash_transfer_pair' || review.reviewReason === 'card_payment_pair' ? button('Confirm Pair', () => setChoices(prev => ({ ...prev, [index]: 'pair' })), choices[index] === 'pair') : null}{review.reviewReason === 'already_confirmed_linked_payment' ? button('Bind', () => setChoices(prev => ({ ...prev, [index]: 'bind' })), choices[index] === 'bind') : null}{review.reviewReason === 'already_confirmed_standalone_debit' ? button('Card only', () => setChoices(prev => ({ ...prev, [index]: 'card' })), choices[index] === 'card') : null}{button('Skip', () => setChoices(prev => ({ ...prev, [index]: 'skip' })), choices[index] === 'skip')}</View></View>)}
        {plan.duplicates.length ? <Text style={{ color: palette.text }}>Skipped ({plan.duplicates.length})</Text> : null}
        {button('Import', () => { void perform(false); }, true, busy || !onAddTransaction || plan.review.some((_, index) => !choices[index]))}
      </View> : null}
    </View> : null}
  </SheetModal>;
}
