import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForecastPaydayWindows } from '../src/finance/forecast.ts';
import { makeMoney } from '../src/finance/money.ts';

const empty = {
  primaryIncomeAmount: 0,
  recurringBills: [],
  debts: [],
  transactions: [],
  currencyCode: 'USD',
};

function bill(id, name, amount, dueDay, category = 'other_bill') {
  return {
    id, name, amount: makeMoney('USD', amount), dueDay, category,
    paymentMethod: 'debit', autoPost: false, active: true,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function debt(id, name, amount, dueDay, category = 'Credit card') {
  return {
    id, name, category, balance: 1200, originalBalance: null, apr: 19.9,
    minimumPayment: amount, dueDay, creditLimit: 5000,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
}

function minorUnits(amount) {
  return Math.round(amount * 100);
}

function assertWindowsReconcile(result) {
  const billKeys = result.windows.flatMap(window => window.bills.map(item => `${item.id}:${item.date}:${item.kind}`));
  assert.equal(billKeys.length, result.billCount);
  assert.equal(new Set(billKeys).size, result.billCount);
  assert.equal(result.windows.reduce((sum, window) => sum + window.bills.length, 0), result.billCount);
  assert.equal(result.windows.reduce((sum, window) => sum + minorUnits(window.billsTotal), 0), minorUnits(result.totalOut));
  assert.equal(result.windows.reduce((sum, window) => sum + minorUnits(window.incomeTotal), 0), minorUnits(result.totalIn));
  assert.equal(result.windows.reduce((sum, window) => sum + minorUnits(window.windowNet), 0), minorUnits(result.projectedInMinusOut));
  for (const window of result.windows) {
    assert.equal(window.bills.reduce((sum, item) => sum + minorUnits(item.amount), 0), minorUnits(window.billsTotal));
  }
}

function income(id, name, amount, frequency, paydayDate) {
  return { id, name, amount, frequency, paydayDate, monthlyAmount: amount };
}

test('groups exact same-day paydays, before-payday bills, and bills through each payday window', () => {
  const result = buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-12-01',
    horizonDays: 30,
    primaryIncomeName: 'Papi',
    primaryIncomeAmount: 1800.10,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-12-11',
    additionalIncomes: [income('mama', 'Mama', 1900.20, 'biweekly', '2026-12-11')],
    recurringBills: [
      bill('rent', 'Rent', 50005, 5, 'housing'),
      bill('internet', 'Internet', 6003, 18, 'utilities'),
      bill('card-fee', 'Card fee', 1751, 29, 'other_bill'),
    ],
    debts: [debt('auto', 'Auto Loan', 200.07, 20, 'Auto loan')],
  });

  assert.equal(result.horizonDays, 30);
  assert.equal(result.totalIn, 7400.60);
  assert.equal(result.totalOut, 777.66);
  assert.equal(result.projectedInMinusOut, 6622.94);
  assert.equal(result.paydayCount, 2);
  assert.equal(result.billCount, 4);
  assert.deepEqual(result.windows.map(window => [window.kind, window.paydayDate]), [
    ['before_first_payday', null],
    ['payday', '2026-12-11'],
    ['payday', '2026-12-25'],
  ]);
  assert.equal(result.windows[0].bills[0].label, 'Rent');
  assert.equal(result.windows[0].billsTotal, 500.05);
  assert.equal(result.windows[0].windowNet, -500.05);
  assert.deepEqual(result.windows[1].sources.map(source => source.name), ['Papi', 'Mama']);
  assert.equal(result.windows[1].incomeTotal, 3700.30);
  assert.equal(result.windows[1].billsTotal, 260.10);
  assert.equal(result.windows[1].windowNet, 3440.20);
  assert.deepEqual(result.windows[1].bills.map(item => item.label), ['Internet', 'Auto Loan']);
  assert.equal(result.windows[1].bills[0].subtitle, 'Utilities');
  assert.equal(result.windows[1].bills[1].subtitle, 'Auto Loan · Minimum');
  assert.equal(result.windows[2].billsTotal, 17.51);
  assert.equal(result.windows[2].windowNet, 3682.79);
  assertWindowsReconcile(result);
});

test('omits an empty pre-payday group and reconciles payday windows exactly', () => {
  const result = buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-12-01',
    horizonDays: 30,
    primaryIncomeName: 'Papi',
    primaryIncomeAmount: 1800.10,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-12-11',
    recurringBills: [
      bill('internet', 'Internet', 6003, 18, 'utilities'),
      bill('card-fee', 'Card fee', 1751, 29, 'other_bill'),
    ],
  });

  assert.equal(result.windows.some(window => window.kind === 'before_first_payday'), false);
  assert.deepEqual(result.windows.map(window => window.paydayDate), ['2026-12-11', '2026-12-25']);
  assertWindowsReconcile(result);
});

test('counts exact biweekly paydays across 30, 60, and 90 day horizons, including a three-payday month', () => {
  const make = (horizonDays) => buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-07-01',
    horizonDays,
    primaryIncomeName: 'Weekly-to-biweekly job',
    primaryIncomeAmount: 250.25,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-07-03',
  });
  const thirty = make(30);
  const sixty = make(60);
  const ninety = make(90);

  assert.deepEqual([thirty.paydayCount, sixty.paydayCount, ninety.paydayCount], [3, 5, 7]);
  assert.deepEqual([thirty.totalIn, sixty.totalIn, ninety.totalIn], [750.75, 1251.25, 1751.75]);
  assert.deepEqual([thirty.horizonDays, sixty.horizonDays, ninety.horizonDays], [30, 60, 90]);
  assert.deepEqual(thirty.windows.map(window => window.paydayDate), ['2026-07-03', '2026-07-17', '2026-07-31']);
});

test('uses deterministic paydays for legacy income without saved payday dates', () => {
  const result = buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-12-01',
    horizonDays: 60,
    primaryIncomeName: 'Legacy weekly',
    primaryIncomeAmount: 100.01,
    primaryPayFrequency: 'weekly',
    additionalIncomes: [
      income('legacy-monthly', 'Legacy monthly', 700, 'monthly', undefined),
      income('legacy-biweekly', 'Legacy biweekly', 200.02, 'biweekly', undefined),
    ],
  });

  assert.equal(result.totalIn, 2600.19);
  assert.equal(result.paydayCount, 10);
  assert.equal(result.windows[0].paydayDate, '2026-12-03');
  assert.deepEqual(result.windows.map(window => window.paydayDate), [
    '2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-01', '2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28',
  ]);
  assert.equal(result.windows.find(window => window.paydayDate === '2027-01-01').sources[0].name, 'Legacy monthly');
  assert.deepEqual(result.windows[0].sources.map(source => source.name), ['Legacy weekly', 'Legacy biweekly']);
});
