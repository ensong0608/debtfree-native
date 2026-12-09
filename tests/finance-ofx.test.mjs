import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseOfx } from '../src/finance/ofx.ts';
import { parseBankCsv } from '../src/finance/csv.ts';
import { buildStatementPayload, confirmPair, createImportStateStorage, matchServerReplayPayload, planStatementImport, reconcileImportManifestAfterCrash } from '../src/finance/statement-import.ts';
import { decodeStatement, MAX_STATEMENT_BYTES, pickStatementFile } from '../src/statement-file-picker.ts';
const sha = async text => createHash('sha256').update(text).digest('hex');
const ofx = (transaction, { issuer = '<ORG>Bank', account = '<ACCTID>123', xml = false } = {}) => `${issuer}<STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>987${account}</BANKACCTFROM><BANKTRANLIST><STMTTRN>${transaction}</STMTTRN></BANKTRANLIST></STMTRS>${xml ? '</OFX>' : ''}`;
const trn = '<TRNTYPE>DEBIT<DTPOSTED>20261201000000<TRNAMT>-5.50<FITID> AbC <NAME>Coffee';
const cash = { id: 'cash', kind: 'cash' }, card = { id: 'card', kind: 'credit_card', fundingCashAccountId: 'cash' };
const row = (account, n, date = '2026-12-01', fit = 'id') => ({ account, date, amount: { currency: 'USD', minorUnits: n }, payee: 'Coffee', originKey: `origin-${account.id}`, exactFitId: fit, anchored: true });
const plan = (rows, existing = [], pending = [], smart = true) => planStatementImport(rows, existing, pending, {}, smart);
const payload = { accountId: 'card', cashAccountId: 'cash', toCashAccountId: null, savingsGoalId: null, date: '2026-12-01', appliesToDate: null, amount: { currency: 'USD', minorUnits: 550 }, category: 'payment', payee: 'Coffee', memo: null, purchaseTag: null, source: 'manual', reconciled: false, principalMinorUnits: null, interestMinorUnits: null, escrowMinorUnits: null, feeMinorUnits: null };
const ledger = { ...payload, id: 'tx', deletedAt: null };
const entry = { transactionId: 'tx', payload, fitIdLegs: [{ originKey: 'origin', exactFitId: ' AbC ' }], status: 'dispatched' };
const manifest = { fitIdProofs: {}, activeBatch: { entries: [entry] } };

test('picker caps bytes, decodes and cleans copied files on success, cancel and error', async () => {
  assert.equal(decodeStatement(Uint8Array.from([0xef, 0xbb, 0xbf, 65])), 'A');
  assert.equal(decodeStatement(Uint8Array.from([0x80, 0xe9])), '€é');
  let deleted = 0, reads = 0;
  const asset = { uri: 'cache:file', name: 'x.csv' };
  const deps = { pick: async () => ({ canceled: false, assets: [asset] }), file: () => ({ size: 1, bytes: async () => { reads++; return Uint8Array.from([65]); }, delete: () => { deleted++; } }) };
  assert.equal((await pickStatementFile(deps)).text, 'A');
  await pickStatementFile({ ...deps, pick: async () => ({ canceled: true, assets: [asset] }) });
  await assert.rejects(pickStatementFile({ ...deps, file: () => ({ ...deps.file(), size: MAX_STATEMENT_BYTES + 1 }) }), /5 MB/);
  await assert.rejects(pickStatementFile({ ...deps, file: () => ({ ...deps.file(), bytes: async () => { throw new Error('read'); } }) }), /read/);
  assert.equal(deleted, 4); assert.equal(reads, 1);
});

test('same FITID in one batch is a duplicate, including without smart reconciliation', () => {
  for (const smart of [true, false]) {
    const result = plan([row(cash, -550), row(cash, -550)], [], [], smart);
    assert.equal(result.ready.length, 1); assert.equal(result.duplicates.length, 1);
  }
});

test('concurrent manifest batch preparation is serialized across storage instances', async () => {
  const values = new Map();
  const store = { getItem: async k => values.get(k) ?? null, setItem: async (k, v) => { await new Promise(resolve => setTimeout(resolve, 1)); values.set(k, v); }, removeItem: async k => { values.delete(k); } };
  let n = 0; const make = () => createImportStateStorage(store, 'u', 'h', () => `g${++n}`);
  const results = await Promise.allSettled([make().prepareBatch([{ ...entry, status: 'ready' }]), make().prepareBatch([{ ...entry, status: 'ready' }])]);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
});

test('SGML and XML preserve FITID, hash exact account and parse exact money', async () => {
  const [s] = await parseOfx(ofx(trn), 'USD', sha);
  assert.equal(s.rows[0].exactFitId, ' AbC '); assert.equal(s.rows[0].amount.minorUnits, -550);
  assert.equal(s.rows[0].originKey, `BANK||987|${await sha('123')}`);
  const xml = '<OFX><SIGNONMSGSRSV1><ORG>B</ORG></SIGNONMSGSRSV1><CREDITCARDMSGSRSV1><CCSTMTRS><CURDEF>USD</CURDEF><CCACCTFROM><ACCTID>456</ACCTID></CCACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>5.50</TRNAMT><FITID>x</FITID><NAME>Pay</NAME></STMTTRN></BANKTRANLIST></CCSTMTRS></CREDITCARDMSGSRSV1></OFX>';
  assert.equal((await parseOfx(xml, 'USD', sha))[0].accountType, 'credit_card');
  await assert.rejects(parseOfx(ofx(trn.replace('20261201', '20260230')), 'USD', sha));
});
test('corrections and missing identities are always held', async () => {
  for (const tag of ['<CORRECTFITID>old', '<CORRECTACTION>REPLACE', '<CORRECTACTION>DELETE']) {
    const [s] = await parseOfx(ofx(trn + tag), 'USD', sha);
    assert.equal(plan([{ ...s.rows[0], account: cash }]).review[0].reviewReason, 'correction');
  }
  for (const text of [ofx(trn, { issuer: '', account: '<ACCTID>123' }).replace('<BANKID>987', ''), ofx(trn, { account: '' }), ofx(trn.replace('<FITID> AbC ', ''))]) {
    const [s] = await parseOfx(text, 'USD', sha); assert.equal(s.rows[0].anchored, false);
    assert.equal(plan([{ ...s.rows[0], account: cash }], [], [], false).review[0].reviewReason, 'unanchored');
  }
});
test('cash and card pairs produce one payload and two proofs', () => {
  for (const dest of [{ id: 'savings', kind: 'cash' }, card]) {
    const result = plan([row(cash, -550), row(dest, 550, '2026-12-04')]);
    const review = result.review[0], confirmed = confirmPair(review);
    assert.equal(result.ready.length, 0); assert.equal(confirmed.fitIdLegs.length, 2);
    assert.equal(confirmed.payload.category, dest.kind === 'cash' ? 'transfer' : 'payment');
    assert.equal(confirmed.payload.cashAccountId, 'cash');
    assert.equal(confirmed.payload.accountId, dest.kind === 'cash' ? null : 'card');
  }
});
test('linked or standalone earlier debit never double deducts', () => {
  const linked = plan([row(card, 550)], [ledger]).review[0];
  assert.equal(linked.reviewReason, 'already_confirmed_linked_payment'); assert.equal(confirmPair(linked).payload, null);
  const debit = { ...ledger, category: 'debit_spending', accountId: null };
  const review = plan([row(card, 550)], [debit]).review[0];
  assert.equal(review.reviewReason, 'already_confirmed_standalone_debit');
  assert.equal(confirmPair(review, 'card_only_payment').payload.cashAccountId, null);
  assert.deepEqual(confirmPair(review, 'skip').fitIdLegs, []);
});
test('ambiguous pairs stay in review and fuzzy coffee remains visible', () => {
  assert.ok(plan([row(cash, -550), row(card, 550), row({ ...card, id: 'card2' }, 550)]).review.every(r => r.reviewReason === 'ambiguous_pair'));
  const old = { ...ledger, accountId: null, category: 'debit_spending', date: '2026-11-29' };
  const review = plan([row(cash, -550)], [old]).review[0];
  assert.equal(review.fuzzyTag, 'Check · 2d'); assert.equal(review.importAsSeparate, false);
  assert.equal(plan([row(cash, -550)], [old], [], false).ready.length, 1);
  assert.equal(parseBankCsv('Date,Payee,Amount\n2026-12-01,Coffee,-5.50', [old], 'USD')[0].likelyDuplicate, false);
});
test('recovery confirms only full matching content and keeps mismatches unbound', () => {
  assert.equal(matchServerReplayPayload(payload, ledger), true);
  const ok = reconcileImportManifestAfterCrash(manifest, [ledger], []);
  assert.equal(ok.activeBatch.entries[0].status, 'confirmed'); assert.equal(ok.fitIdProofs['origin\0 AbC '], 'tx');
  for (const changed of [{ reconciled: true }, { purchaseTag: 'shopping' }, { memo: 'edited' }, { principalMinorUnits: 1 }, { amount: { currency: 'USD', minorUnits: 551 } }, { deletedAt: '2026-12-02' }]) {
    const out = reconcileImportManifestAfterCrash(manifest, [{ ...ledger, ...changed }], []);
    assert.equal(out.activeBatch.entries[0].status, 'needs_reconciliation'); assert.deepEqual(out.fitIdProofs, {});
  }
  assert.equal(reconcileImportManifestAfterCrash(manifest, [], []).activeBatch.entries[0].status, 'replayable');
  const pending = [{ members: [{ domain: 'transactions', rowId: 'tx', desired: ledger }] }];
  assert.equal(reconcileImportManifestAfterCrash(manifest, [], pending).activeBatch.entries[0].status, 'pending_journal');
});
test('storage swap and safe statement payload', async () => {
  const values = new Map(), store = { getItem: async k => values.get(k) ?? null, setItem: async (k,v) => { values.set(k,v); }, removeItem: async k => { values.delete(k); } };
  let n = 0; const storage = createImportStateStorage(store, 'user', 'household', () => `g${++n}`);
  await storage.save(manifest); assert.deepEqual(await storage.load(), manifest); assert.ok(values.has('import_state:user:household'));
  const tx = buildStatementPayload({ ...row(card, 550), memo: 'Auto-recorded recurring bill test' }, { billId: 'b', accountId: 'card', cycleMonth: '2026-12', appliesToDate: '2026-12-03' });
  assert.equal(tx.memo, null); assert.equal(tx.billId, 'b'); assert.equal(tx.principalMinorUnits, undefined);
  assert.equal(buildStatementPayload({ ...row(card, 550), memo: '[bill:other]' }, { billId: 'b', accountId: 'card', cycleMonth: '2026-12', appliesToDate: '2026-12-03' }).billId, undefined);
});

test('recovery rejects missing evidence and each replay field mismatch', () => {
  for (const [key, value] of Object.entries({ accountId: 'other', cashAccountId: 'other', toCashAccountId: 'other', savingsGoalId: 'other', date: '2026-12-02', appliesToDate: '2026-12-03', category: 'purchase', payee: 'Other', source: 'system', interestMinorUnits: 1, escrowMinorUnits: 1, feeMinorUnits: 1 })) {
    assert.equal(matchServerReplayPayload(payload, { ...ledger, [key]: value }), false, key);
  }
  const missing = { ...ledger }; delete missing.reconciled;
  assert.equal(matchServerReplayPayload(payload, missing), false);
});
test('batch is durable before dispatch and can be recovered after commit', async () => {
  const values = new Map(), store = { getItem: async k => values.get(k) ?? null, setItem: async (k,v) => { values.set(k,v); }, removeItem: async k => { values.delete(k); } };
  let n = 0; const storage = createImportStateStorage(store, 'u', 'h', () => `g${++n}`);
  await storage.prepareBatch([{ ...entry, status: 'ready' }]);
  assert.equal((await storage.load()).activeBatch.entries[0].status, 'ready');
  assert.deepEqual(await storage.markDispatched('tx'), payload);
  const after = reconcileImportManifestAfterCrash(await storage.load(), [ledger], []);
  await storage.save(after);
  assert.equal((await storage.load()).fitIdProofs['origin\0 AbC '], 'tx');
});
test('positive cash statement deposits classify as cash_deposit while debits stay debit_spending', () => {
  const checking = { id: 'chk', kind: 'cash' };
  const deposit = buildStatementPayload({ date: '2026-12-01', amount: { currency: 'USD', minorUnits: 250000 }, payee: 'Payroll', account: checking });
  const spending = buildStatementPayload({ date: '2026-12-02', amount: { currency: 'USD', minorUnits: -4500 }, payee: 'Grocery', account: checking });
  assert.equal(deposit.category, 'cash_deposit');
  assert.equal(deposit.amount.minorUnits, 250000);
  assert.equal(spending.category, 'debit_spending');
  assert.equal(spending.amount.minorUnits, 4500);
});
