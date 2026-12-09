import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
    assert.equal(window.bills.filter(item => item.affectsCashOut).reduce((sum, item) => sum + minorUnits(item.amount), 0), minorUnits(window.billsTotal));
    assert.equal(window.bills.filter(item => !item.affectsCashOut).reduce((sum, item) => sum + minorUnits(item.amount), 0), minorUnits(window.cardChargesTotal));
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
  assert.equal(result.totalOut, 795.17);
  assert.equal(result.projectedInMinusOut, 6605.43);
  assert.equal(result.paydayCount, 2);
  assert.equal(result.billCount, 5);
  assert.deepEqual(result.windows.map(window => [window.kind, window.paydayDate]), [
    ['previous_payday', '2026-11-27'],
    ['payday', '2026-12-11'],
    ['payday', '2026-12-25'],
  ]);
  assert.equal(result.windows[0].budgetMonth, '2026-11');
  assert.equal(result.windows[0].incomeTotal, 0);
  assert.equal(result.windows[0].priorIncomeTotal, 3700.30);
  assert.deepEqual(result.windows[0].bills.map(item => [item.label, item.date, item.status]), [
    ['Card fee', '2026-11-29', 'overdue'],
    ['Rent', '2026-12-05', 'upcoming'],
  ]);
  assert.equal(result.windows[0].billsTotal, 517.56);
  assert.equal(result.windows[0].windowNet, -517.56);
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

test('keeps previous payday context with no pre-payday bills and reconciles payday windows exactly', () => {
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
      { ...bill('card-fee', 'Card fee', 1751, 29, 'other_bill'), createdAt: '2026-12-01T00:00:00Z' },
    ],
  });

  assert.equal(result.windows.some(window => window.kind === 'before_first_payday'), false);
  assert.deepEqual(result.windows.map(window => [window.kind, window.paydayDate]), [
    ['previous_payday', '2026-11-27'],
    ['payday', '2026-12-11'],
    ['payday', '2026-12-25'],
  ]);
  assert.equal(result.windows[0].bills.length, 0);
  assert.equal(result.windows[0].incomeTotal, 0);
  assert.equal(result.windows[0].priorIncomeTotal, 1800.10);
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
  assert.deepEqual(
    thirty.windows.filter(window => window.kind === 'payday').map(window => window.paydayDate),
    ['2026-07-03', '2026-07-17', '2026-07-31'],
  );
  assert.equal(thirty.windows[0].kind, 'previous_payday');
  assert.equal(thirty.windows[0].paydayDate, '2026-06-19');
  assert.equal(thirty.windows[0].incomeTotal, 0);
  assert.equal(thirty.windows[0].priorIncomeTotal, 250.25);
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
  assert.equal(result.windows.some(window => window.kind === 'previous_payday'), false);
});

test('shows prior payday with overdue and upcoming open bills counted once while excluding paid bills and past income from totals', () => {
  const result = buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-12-03',
    horizonDays: 30,
    primaryIncomeName: 'Salary',
    primaryIncomeAmount: 2400,
    primaryPayFrequency: 'monthly',
    primaryPaydayDate: '2026-11-27',
    additionalIncomes: [income('bonus', 'Side gig', 1000, 'monthly', '2026-12-19')],
    recurringBills: [
      bill('electric', 'Electric', 12000, 30, 'utilities'),
      bill('rent', 'Rent', 150000, 1, 'housing'),
      bill('internet', 'Internet', 6000, 10, 'utilities'),
    ],
    transactions: [
      {
        id: 'tx-rent-dec',
        date: '2026-12-01',
        appliesToDate: '2026-12-01',
        category: 'debit_bill',
        amount: makeMoney('USD', 150000),
        accountId: null,
        payee: 'Rent',
        memo: '[bill:rent]',
        source: 'manual',
        reconciled: false,
        createdAt: '2026-12-01T12:00:00Z',
        deletedAt: null,
      },
    ],
  });

  const prev = result.windows[0];
  assert.equal(prev.kind, 'previous_payday');
  assert.equal(prev.paydayDate, '2026-11-27');
  assert.equal(prev.budgetMonth, '2026-11');
  assert.equal(prev.incomeTotal, 0);
  assert.equal(prev.priorIncomeTotal, 2400);
  assert.deepEqual(prev.bills.map(item => [item.label, item.date, item.status, item.amount]), [
    ['Electric', '2026-11-30', 'overdue', 120],
    ['Internet', '2026-12-10', 'upcoming', 60],
  ]);
  assert.deepEqual(prev.coveredPaidBills.map(item => [item.label, item.date, item.status, item.amount]), [
    ['Rent', '2026-12-01', 'paid', 1500],
  ]);
  assert.equal(prev.coveredPaidTotal, 1500);
  assert.equal(result.totalIn, 3400);
  assert.equal(result.totalOut, 180 + 120 + 1500);
  assert.equal(result.projectedInMinusOut, 3400 - 1800);
  assertWindowsReconcile(result);
});

test('includes credit-funded subscriptions and utilities without double-counting them in cash Bills Out', () => {
  const result = buildForecastPaydayWindows({
    ...empty,
    todayDate: '2026-12-03',
    horizonDays: 30,
    primaryIncomeName: 'Salary',
    primaryIncomeAmount: 2000,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-12-11',
    debts: [debt('citi', 'Citi Costco', 250, 20, 'Credit card')],
    recurringBills: [
      { ...bill('netflix', 'Netflix', 2699, 5, 'subscription'), paymentMethod: 'credit', creditAccountId: 'citi' },
      { ...bill('phone', 'Phone', 13973, 9, 'utilities'), paymentMethod: 'credit', creditAccountId: 'citi' },
      bill('water', 'Water', 5000, 15, 'utilities'),
    ],
  });

  const prev = result.windows.find(w => w.kind === 'previous_payday');
  assert.ok(prev);
  assert.deepEqual(prev.bills.map(b => [b.label, b.paymentMethod, b.affectsCashOut, b.amount]), [
    ['Netflix', 'credit', false, 26.99],
    ['Phone', 'credit', false, 139.73],
  ]);
  assert.equal(prev.billsTotal, 0);
  assert.equal(prev.cardChargesTotal, 166.72);

  // Cash totalOut includes only debit Water ($50) + Citi minimum ($250) = $300 (never double-counting Netflix/Phone).
  assert.equal(result.totalOut, 300);
  assertWindowsReconcile(result);
});

test('ForecastTimeline uses theme palette tokens and collapses previous payday by default with chevron', () => {
  const source = fs.readFileSync(new URL('../src/components/ForecastTimeline.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /#15803D|#84FB7F|rgba\(34,\s*197,\s*94|rgba\(73,\s*204,\s*104|rgba\(132,\s*251,\s*127/i);
  assert.match(source, /palette\.selection/);
  assert.match(source, /palette\.brand/);
  assert.match(source, /useState\(false\)/);
  assert.match(source, /chevronDown/);
  assert.match(source, /chevronRight/);
});

test('Budget Forecast Simulate extra sheet passes nonce-based scoped unsaved draft handoff and leaves Progress 30% Advisor untouched', () => {
  const home = fs.readFileSync(new URL('../src/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  const budget = fs.readFileSync(new URL('../src/screens/BudgetScreen.tsx', import.meta.url), 'utf8');
  const timeline = fs.readFileSync(new URL('../src/components/ForecastTimeline.tsx', import.meta.url), 'utf8');
  const sheet = fs.readFileSync(new URL('../src/components/PaydaySimulateSheet.tsx', import.meta.url), 'utf8');
  const debt = fs.readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(budget, /useCapability\('payday_confidence'\)/);
  assert.doesNotMatch(home, /Simulate extra/);
  assert.match(timeline, /Est\. safe extra today/);
  assert.match(timeline, /See math & simulate →/);
  assert.match(home, /showPaydaySimulate && safeExtra \?/);
  assert.match(home, /nonce:\s*\+\+handoffNonceRef\.current/);
  assert.match(home, /onSimulateExtra=\{amount => \{ setStrategyBoostAmount\(amount\); navigate\('debt', 'Strategy'\); \}\}/);
  assert.match(sheet, /calculateStrategyScenario/);
  assert.match(sheet, /Liquid cash on hand \(reference\)/);
  assert.doesNotMatch(sheet, /Projected in minus out|Due before next payday/);
  assert.match(sheet, /onOpenInStrategy\(\{ monthlyExtra: extraMonthlyPayment, oneTimeExtraAmount: parsed, oneTimeExtraDate: date, strategyScope: scope \}\)/);
  assert.match(debt, /appliedHomeHandoffNonce\.current = homeStrategyDraftHandoff\.nonce/);
  assert.match(home, /excludedObligationDebtIds=\{loanRuntime\.excludedDebtIds\}/);
  assert.match(home, /excludedObligationBillIds=\{archivedLinkedBillIds\}/);
  assert.match(budget, /excludedObligationDebtIds/);
  assert.match(budget, /excludedObligationBillIds/);
});
