import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBankCsvFormat, parseBankCsv } from '../src/finance/csv.ts';
import { parseStatement, buildStatementPayload, planStatementImport } from '../src/finance/statement-import.ts';

const formats = [
  ['chase', 'Transaction Date,Post Date,Description,Type,Amount\n12/01/2026,12/02/2026,Cafe,Sale,-42'],
  ['citi', 'Status,Date,Description,Debit,Credit\nCleared,12/01/2026,Cafe,42,'],
  ['amex', 'Date,Description,Amount,Card Member\n12/01/2026,Cafe,42,Alex'],
  ['bank-of-america', 'Posted Date,Reference Number,Payee,Address,Amount\n12/01/2026,1,Cafe,Here,-42'],
  ['capital-one', 'Transaction Date,Posted Date,Card No.,Description,Debit,Credit\n12/01/2026,12/02/2026,123,Cafe,42,'],
  ['discover', 'Trans. Date,Post Date,Description,Amount\n12/01/2026,12/02/2026,Cafe,42'],
  ['penfed', 'Transaction Date,Description,Debit,Credit\n12/01/2026,Cafe,42,'],
  ['us-bank', 'Date,Transaction,Name,Memo,Amount\n12/01/2026,Sale,Cafe,,-42'],
  ['wells-fargo', '"12/01/2026","-42.10","*","","Cafe"'],
];
for (const [id, csv] of formats) test(`detect and parse ${id}`, () => {
  const result = detectBankCsvFormat(csv);
  assert.equal(result.formatId, id);
  assert.equal(result.sampleRows[0].payee, 'Cafe');
  assert.equal(result.sampleRows[0].direction, 'charge');
});

test('ambiguous three-column CSV remains generic without identifying evidence', () => {
  assert.equal(detectBankCsvFormat('Date,Description,Amount\n12/01/2026,Cafe,-42').formatId, 'generic');
  assert.equal(detectBankCsvFormat('Date,Description,Amount,Balance\n12/01/2026,Cafe,-42,100').formatId, 'penfed');
  assert.equal(detectBankCsvFormat('Date,Description,Amount\n12/01/2026,Cafe,42\n12/02/2026,Payment,-42').formatId, 'amex');
});

test('flip consistently reverses preview and imported direction for signed and split amounts', async () => {
  for (const csv of ['Date,Description,Amount\n12/01/2026,Cafe,42', 'Date,Description,Debit,Credit\n12/01/2026,Cafe,42,']) {
    for (const chargesPositive of [true, false]) {
      const preview = detectBankCsvFormat(csv, { chargesPositive });
      const [row] = await parseStatement('csv', csv, { id: 'card', kind: 'credit_card' }, 'USD', async () => '', { mapping: preview.mapping, chargesPositive });
      assert.equal(preview.sampleRows[0].direction, chargesPositive ? 'charge' : 'payment');
      assert.equal(buildStatementPayload(row).category, chargesPositive ? 'purchase' : 'payment');
      assert.equal(Math.sign(row.amount.minorUnits), chargesPositive ? -1 : 1);
      assert.equal(planStatementImport([row], [], [], {}, true).ready.length, 1);
    }
  }
});

test('manual column indices override unrecognized headers', () => {
  const csv = 'Merchant,Value,When\nCafe,-42,12/01/2026';
  const mapping = { hasHeader: true, dateColumnIndex: 2, payeeColumnIndex: 0, amountColumnIndex: 1 };
  assert.equal(parseBankCsv(csv, [], 'USD', { mapping })[0].payee, 'Cafe');
  assert.equal(detectBankCsvFormat(csv, { mapping, chargesPositive: false }).sampleRows[0].direction, 'charge');
});

test('CSV signs permit card payment pairing with cash withdrawals', async () => {
  const card = await parseStatement('csv', 'Date,Description,Amount\n12/01/2026,Card Payment,-42', { id: 'card', kind: 'credit_card', fundingCashAccountId: 'cash' }, 'USD', async () => '', { chargesPositive: true });
  const cash = await parseStatement('csv', 'Date,Description,Amount\n12/01/2026,Card Payment,-42', { id: 'cash', kind: 'cash' }, 'USD', async () => '', { chargesPositive: false });
  assert.equal(buildStatementPayload(card[0]).category, 'payment');
  assert.equal(buildStatementPayload(cash[0]).category, 'debit_spending');
  const plan = planStatementImport([...card, ...cash], [], [], {}, true);
  assert.equal(plan.review.length, 1);
  assert.equal(plan.review[0].reviewReason, 'card_payment_pair');
});

