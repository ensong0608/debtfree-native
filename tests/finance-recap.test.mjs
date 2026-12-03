import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { moneyFromMajor } from '../src/finance/money.ts';
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const path = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(path))) return next(path.href, context);
  }
  return next(specifier, context);
} });

const {
  resolveDefaultRecapMonth,
  resolveFirstTrackedMonth,
  summarizeMonthlyDebtRecap,
  summarizeMonthlyDebtRecapTrend,
} = await import('../src/finance/recap.ts');

const debts = [
  { id: 'a', name: 'Card A', minimumPayment: 100 },
  { id: 'b', name: 'Card B', minimumPayment: 75 },
];

function tx(category, amount, month = '2026-11', accountId = 'a', overrides = {}) {
  return {
    id: `${category}-${month}-${accountId}-${amount}`,
    accountId,
    date: `${month}-12`,
    amount: moneyFromMajor(amount, 'USD'),
    category,
    payee: 'Fixture',
    source: 'manual',
    reconciled: false,
    createdAt: `${month}-12T12:00:00.000Z`,
    deletedAt: null,
    ...overrides,
  };
}

const summarize = (transactions, extra = {}) => summarizeMonthlyDebtRecap({
  month: '2026-11', transactions, debts, strategy: 'avalanche', currencyCode: 'USD', ...extra,
});

test('recap totals include confirmed payments and exclude pending and deleted transactions', () => {
  const recap = summarize([
    tx('payment', 150),
    tx('payment', 50, '2026-11', 'b'),
    tx('payment', 900, '2026-11', 'a', { isPending: true }),
    tx('payment', 800, '2026-11', 'a', { deletedAt: '2026-11-13T00:00:00.000Z' }),
    tx('purchase', 20),
    tx('utilities', 10),
    tx('interest', 4),
    tx('annual_fee', 2),
    tx('refund', 8, '2026-11', 'b'),
    tx('credit_adjustment', 2, '2026-11', 'b'),
    tx('payment', 100, '2026-11', null),
    tx('payment', 100, '2026-11', 'other'),
  ]);

  assert.equal(recap.totalDebtPaid, 200);
  assert.equal(recap.minimumsCovered, 150);
  assert.equal(recap.extraPaid, 50);
  assert.equal(recap.newCharges, 30);
  assert.equal(recap.interestAndFees, 6);
  assert.equal(recap.refunds, 10);
  assert.equal(recap.debtBalanceDown, 174);
  assert.equal(recap.hasActivity, true);
  assert.equal(recap.strategyLabel, 'Avalanche');
  assert.deepEqual(recap.accountBreakdowns, [
    { accountId: 'a', name: 'Card A', paid: 150, extraPaid: 50, charges: 30, netReduction: 114 },
    { accountId: 'b', name: 'Card B', paid: 50, extraPaid: 0, charges: 0, netReduction: 60 },
  ]);
});

test('balance up is reported when charges and fees exceed recorded payments', () => {
  const recap = summarize([tx('payment', 100), tx('purchase', 240), tx('fee', 15)]);
  assert.equal(recap.totalDebtPaid, 100);
  assert.equal(recap.debtBalanceDown, -155);
});

test('planned income is unavailable as actual take-home unless recorded take-home is supplied', () => {
  const withoutRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: undefined });
  const withRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: 2000 });
  const withInvalidRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: 0 });
  assert.equal(withoutRecordedTakeHome.takeHomeIncome, null);
  assert.equal(withoutRecordedTakeHome.extraPaidSharePercent, null);
  assert.equal(withInvalidRecordedTakeHome.takeHomeIncome, null);
  assert.equal(withInvalidRecordedTakeHome.extraPaidSharePercent, null);
  assert.equal(withRecordedTakeHome.takeHomeIncome, 2000);
  assert.equal(withRecordedTakeHome.extraPaidSharePercent, 2.5);
  assert.equal(summarize([tx('payment', 100)], { recordedTakeHome: 2000 }).extraPaidSharePercent, 0);
});

test('trend spans first tracked month through current month and keeps empty tracked months', () => {
  const transactions = [
    tx('payment', 999, '2026-06', 'a', { deletedAt: '2026-06-13T00:00:00.000Z' }),
    tx('payment', 888, '2026-07', 'a', { isPending: true }),
    tx('payment', 110, '2026-08'),
    tx('payment', 777, '2026-09', 'a', { deletedAt: '2026-09-13T00:00:00.000Z' }),
    tx('payment', 130, '2026-10'),
    tx('payment', 140, '2026-12'),
    tx('payment', 555, '2027-01'),
  ];
  const trend = summarizeMonthlyDebtRecapTrend({ currentMonth: '2026-12', transactions, debts, strategy: 'custom', currencyCode: 'USD' });
  const sameRangeForAnySelectedMonth = summarizeMonthlyDebtRecapTrend({ currentMonth: '2026-12', transactions, debts, strategy: 'custom', currencyCode: 'USD' });
  assert.deepEqual(trend.map(point => point.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(trend.map(point => point.extraPaid), [10, 0, 30, 0, 40]);
  assert.deepEqual(trend.map(point => point.totalDebtPaid), [110, 0, 130, 0, 140]);
  assert.deepEqual(trend.map(point => point.shortLabel), ['Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.deepEqual(trend, sameRangeForAnySelectedMonth);
  assert.equal(trend.at(-1).month, '2026-12');
  assert.equal(trend[1].hasActivity, false);
  assert.equal(trend[3].hasActivity, false);
});

test('first tracked month is earliest confirmed linked debt activity, capped at current month', () => {
  const transactions = [
    tx('payment', 10, '2026-06'),
    tx('payment', 10, '2026-07', 'a', { isPending: true }),
    tx('payment', 10, '2026-08', 'a', { deletedAt: '2026-08-13T00:00:00.000Z' }),
    tx('payment', 10, '2026-09', 'other'),
    tx('payment', 10, '2026-10'),
    tx('payment', 10, '2026-12'),
  ];
  assert.equal(resolveFirstTrackedMonth(transactions, debts, '2026-11'), '2026-06');
  assert.equal(resolveFirstTrackedMonth(transactions, debts, '2026-05'), '2026-05');
  assert.equal(resolveFirstTrackedMonth([], debts, '2026-11'), '2026-11');
});

test('default month selects latest completed tracked month, falling back to current', () => {
  const transactions = [
    tx('payment', 10, '2026-08'),
    tx('payment', 10, '2026-10', 'a', { isPending: true }),
    tx('payment', 10, '2026-11', 'other'),
    tx('payment', 10, '2026-12'),
  ];
  assert.equal(resolveDefaultRecapMonth(transactions, debts, '2026-11'), '2026-08');
  assert.equal(resolveDefaultRecapMonth([tx('payment', 10, '2026-11')], debts, '2026-11'), '2026-11');
  assert.equal(resolveDefaultRecapMonth([], debts, '2026-11'), '2026-11');
});
