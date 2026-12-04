import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getScheduledObligationRows,
  shiftMonthString,
  sortScheduledObligationRows,
} from '../src/finance/payment-matching.ts';
import { makeMoney } from '../src/finance/money.ts';

function bill(id, name, amountMinor, dueDay, createdAt = '2026-10-01T00:00:00Z') {
  return {
    id,
    name,
    amount: makeMoney('USD', amountMinor),
    dueDay,
    category: 'utilities',
    paymentMethod: 'debit',
    autoPost: false,
    active: true,
    createdAt,
  };
}

function debitTx(id, billId, date, amountMinor, appliesToDate = null) {
  return {
    id,
    accountId: null,
    date,
    appliesToDate,
    amount: makeMoney('USD', amountMinor),
    category: 'debit_bill',
    payee: billId,
    memo: `[bill:${billId}]`,
    source: 'manual',
    reconciled: false,
    createdAt: `${date}T12:00:00Z`,
    deletedAt: null,
  };
}

test('shiftMonthString crosses Jan/Dec year boundaries cleanly in both directions', () => {
  assert.equal(shiftMonthString('2026-12', -1), '2026-11');
  assert.equal(shiftMonthString('2026-01', -1), '2025-12');
  assert.equal(shiftMonthString('2025-12', 1), '2026-01');
  assert.equal(shiftMonthString('2026-12', -12), '2025-12');
});

test('getScheduledObligationRows exposes historical months without fabricating pre-creation cycles and preserves early payment matching', () => {
  const rows = getScheduledObligationRows({
    debts: [],
    recurringBills: [
      bill('rent', 'Rent', 150000, 1, '2026-11-01T00:00:00Z'),
      bill('power', 'Power', 12000, 10, '2026-11-01T00:00:00Z'),
      bill('water', 'Water', 5000, 15, '2026-12-01T00:00:00Z'),
    ],
    transactions: [
      debitTx('tx-rent-nov', 'rent', '2026-11-01', 150000, '2026-11-01'),
      debitTx('tx-power-nov-partial', 'power', '2026-11-12', 6000, '2026-11-10'),
      debitTx('tx-rent-dec-early', 'rent', '2026-11-28', 150000, '2026-12-01'),
    ],
    asOfDate: '2026-12-03',
    currencyCode: 'USD',
    pastMonths: 12,
  });

  // No duplicate row IDs across overdue + historical + future months.
  const ids = rows.map(row => row.id);
  assert.equal(new Set(ids).size, ids.length);

  // October has zero fabricated rows because bills started Nov 1 / Dec 1.
  assert.equal(rows.filter(row => row.dueCycleMonth === '2026-10').length, 0);

  // November shows Rent (paid) and Power (partial/unpaid), never Water (created Dec 1).
  const novRows = rows.filter(row => row.dueCycleMonth === '2026-11');
  assert.deepEqual(novRows.map(row => [row.name, row.state.status]), [
    ['Rent', 'paid'],
    ['Power', 'partially_paid'],
  ]);
  const powerNov = novRows.find(row => row.name === 'Power');
  assert.equal(powerNov.state.confirmedMatch.isPartiallyPaid, true);

  // Early payment on Nov 28 with appliesToDate Dec 1 settles Dec Rent.
  const decRows = rows.filter(row => row.dueCycleMonth === '2026-12');
  const rentDec = decRows.find(row => row.name === 'Rent');
  assert.equal(rentDec.state.status, 'paid');

  // Unpaid/partial stay at the top in due-date order, paid go below in due-date order.
  const groupedNov = sortScheduledObligationRows(novRows);
  assert.deepEqual(groupedNov.unpaid.map(row => row.name), ['Power']);
  assert.deepEqual(groupedNov.paid.map(row => row.name), ['Rent']);
  assert.deepEqual(groupedNov.ordered.map(row => row.name), ['Power', 'Rent']);
});
