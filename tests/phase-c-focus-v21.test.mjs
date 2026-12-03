import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadIncomeExplicitZero,
  saveIncomeExplicitZero,
  subscribeIncomeExplicitZero,
  loadTrackingMode,
  saveTrackingMode,
} from '../src/tracking-mode.ts';
import { selectDebtPlanCommitment, resolveSafeToSpendDisplay, calculateSafeToSpendSummary } from '../src/finance/budget.ts';
import { calculateNetWorth } from '../src/finance/cash-accounts.ts';
import { makeMoney } from '../src/finance/money.ts';
import {
  scopedCardLayoutOwnerKey,
  saveTabCardLayout,
  loadTabCardLayout,
  resetAllFocusCardLayouts,
} from '../src/components/card-layout.ts';
import {
  isIncomeConfigured,
  filterTransactionsForFocus,
  summarizeAssetsHistoryTiles,
  summarizeAllBalanceActivity,
  resolveHomeHeroState,
  resolveAccountsHeroState,
  resolveProgressOutflowState,
} from '../src/finance/focus-scope.ts';

function tx(overrides) {
  return {
    id: 'tx-1',
    accountId: null,
    date: '2026-11-10',
    amount: makeMoney('USD', 5000),
    category: 'debit_spending',
    payee: 'Store',
    source: 'manual',
    reconciled: false,
    createdAt: '2026-11-10T00:00:00Z',
    deletedAt: null,
    isPending: false,
    ...overrides,
  };
}

function bill(overrides) {
  return {
    id: 'bill-1',
    name: 'Internet',
    category: 'utilities',
    amount: makeMoney('USD', 8000),
    dueDay: 15,
    paymentMethod: 'debit',
    autoPost: false,
    active: true,
    createdAt: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

function debt(overrides) {
  return {
    id: 'debt-1',
    name: 'Card',
    category: 'Credit card',
    balance: 1000,
    originalBalance: 2000,
    apr: 19.99,
    minimumPayment: 50,
    dueDay: 20,
    creditLimit: 5000,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

test('explicit zero persists per owner and ordered writes', async () => {
  const values = new Map();
  const store = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => { values.set(key, value); } };
  await Promise.all([saveIncomeExplicitZero('a', true, store), saveIncomeExplicitZero('a', false, store), saveIncomeExplicitZero('b', true, store)]);
  assert.equal(await loadIncomeExplicitZero('a', store), false);
  assert.equal(await loadIncomeExplicitZero('b', store), true);
});

test('empty eligible debt has no commitment', () => {
  assert.equal(selectDebtPlanCommitment([], 100, 'USD').total, 0);
  assert.equal(selectDebtPlanCommitment([{ category: 'Mortgage', balance: 100, minimumPayment: 10 }], 100, 'USD').extra, 0);
});

test('safe to spend distinguishes unconfigured, zero and shortfall with currency scale', () => {
  const summary = { income: 0, billsAndDebt: 0, incrementalCaps: 0, goalContributions: 0, capOverage: 0, safeToSpend: 0, status: 'tight' };
  assert.equal(resolveSafeToSpendDisplay(summary, false, 'USD').status, 'unavailable');
  assert.equal(resolveSafeToSpendDisplay(summary, true, 'USD').status, 'tight');
  assert.deepEqual(resolveSafeToSpendDisplay({ ...summary, income: 100, billsAndDebt: 101 }, true, 'JPY'), { safeToSpend: 0, netSigned: -1, shortfallAmount: 1, status: 'shortfall', bufferPercent: 0 });
});

test('isIncomeConfigured handles unconfigured zero, explicit zero, primary, and additional incomes', () => {
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 0, additionalIncomes: [], incomeExplicitZero: false }), false);
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: null, primaryMonthlyIncome: undefined, additionalIncomes: [{ amount: 0, monthlyAmount: 0 }] }), false);
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 0, additionalIncomes: [], incomeExplicitZero: true }), true);
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: 2500, primaryMonthlyIncome: 0, additionalIncomes: [], incomeExplicitZero: false }), true);
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 3000, additionalIncomes: [], incomeExplicitZero: false }), true);
  assert.equal(isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 0, additionalIncomes: [{ amount: 400, monthlyAmount: 400 }], incomeExplicitZero: false }), true);
});

test('filterTransactionsForFocus enforces strict Assets isolation and never infers debit-only from empty debts', () => {
  const mortgage = debt({ id: 'mort-1', name: 'Home Mortgage', category: 'Mortgage', balance: 250000, minimumPayment: 1800, dueDay: 1 });
  const auto = debt({ id: 'auto-1', name: 'Car Loan', category: 'Auto loan', balance: 12000, minimumPayment: 400, dueDay: 10 });
  const card = debt({ id: 'card-1', name: 'Visa', category: 'Credit card', balance: 1500, minimumPayment: 45, dueDay: 20 });

  const bills = [
    bill({ id: 'b-internet', name: 'Fiber Internet', paymentMethod: 'debit', category: 'utilities' }),
    bill({ id: 'b-stream', name: 'Streaming', paymentMethod: 'credit', creditAccountId: 'card-1', category: 'subscription' }),
    bill({ id: 'b-mort', name: 'Mortgage Mirror', paymentMethod: 'debit', category: 'housing', amount: makeMoney('USD', 180000), dueDay: 1 }),
    bill({ id: 'b-auto-divergent', name: 'Auto Mirror', paymentMethod: 'debit', category: 'other_bill', amount: makeMoney('USD', 45000), dueDay: 10 }),
    bill({ id: 'b-orphan-invalid', name: 'Orphan Loan Bill', paymentMethod: 'debit', category: 'housing', active: false }),
  ];

  const pairings = {
    'mort-1': { status: 'linked', billId: 'b-mort', canonical: true },
    'auto-1': { status: 'linked', billId: 'b-auto-divergent' },
    'deleted-loan': { status: 'linked', billId: 'b-orphan-invalid' },
  };
  const historicalBillIdsByDebtId = {
    'archived-loan': ['b-hist-alias'],
  };

  const txs = [
    tx({ id: 'cash-debit-spend', category: 'debit_spending', accountId: null }),
    tx({ id: 'bill:b-internet:2026-11', category: 'debit_bill', accountId: null, source: 'recurring_bill' }),
    tx({ id: 'cash-transfer', category: 'transfer', accountId: null, cashAccountId: 'chk-1', toCashAccountId: 'sav-1' }),
    // Must be excluded in Assets:
    tx({ id: 'card-payment', category: 'payment', accountId: 'card-1' }),
    tx({ id: 'deleted-debt-charge', category: 'purchase', accountId: 'deleted-card-99' }),
    tx({ id: 'archived-debt-fee', category: 'annual_fee', accountId: 'archived-card' }),
    tx({ id: 'orphaned-annual-fee', category: 'annual_fee', accountId: null }),
    tx({ id: 'orphaned-purchase', category: 'purchase', accountId: null }),
    tx({ id: 'bill:b-stream:2026-11', category: 'debit_bill', accountId: null, source: 'recurring_bill' }),
    tx({ id: 'memo-credit-bill', category: 'debit_bill', accountId: null, memo: '[bill:b-stream:2026-11-15]' }),
    tx({ id: 'bill:b-mort:2026-11', category: 'debit_bill', accountId: null, source: 'recurring_bill' }),
    tx({ id: 'memo-divergent-loan', category: 'debit_bill', accountId: null, memo: 'Paid bill:b-auto-divergent' }),
    tx({ id: 'bill:b-hist-alias:2026-10', category: 'debit_bill', accountId: null, source: 'recurring_bill' }),
    tx({ id: 'bill:b-orphan-invalid:2026-11', category: 'debit_bill', accountId: null, source: 'recurring_bill' }),
  ];

  const context = {
    debts: [mortgage, auto, card],
    archivedPaidOffDebtIds: ['archived-card'],
    recurringBills: bills,
    loanBillPairingByDebtId: pairings,
    historicalBillIdsByDebtId,
    currencyCode: 'USD',
  };

  assert.equal(filterTransactionsForFocus(txs, 'debt', context), txs);
  assert.equal(filterTransactionsForFocus(txs, 'all', context), txs);

  const assetsScoped = filterTransactionsForFocus(txs, 'assets', context);
  assert.deepEqual(
    assetsScoped.map(item => item.id),
    ['cash-debit-spend', 'bill:b-internet:2026-11', 'cash-transfer'],
  );

  // Even when debts is empty, Assets still excludes accountId !== null, non-cash categories, paired/historical/invalid bills, and credit bills.
  const assetsEmptyDebts = filterTransactionsForFocus(txs, 'assets', {
    ...context,
    debts: [],
  });
  assert.deepEqual(
    assetsEmptyDebts.map(item => item.id),
    ['cash-debit-spend', 'bill:b-internet:2026-11', 'cash-transfer'],
  );
});

test('summarizeAssetsHistoryTiles sums only confirmed cash billsPaid and debitSpending with currency scale', () => {
  const scoped = [
    tx({ id: 'b1', category: 'debit_bill', amount: makeMoney('BHD', 12500) }), // 12.500
    tx({ id: 'b2', category: 'debit_bill', amount: makeMoney('BHD', 2500), isPending: true }),
    tx({ id: 's1', category: 'debit_spending', amount: makeMoney('BHD', 3450) }), // 3.450
    tx({ id: 's2', category: 'debit_spending', amount: makeMoney('BHD', 1000), deletedAt: '2026-11-11T00:00:00Z' }),
    tx({ id: 's3', category: 'debit_spending', amount: makeMoney('BHD', 5000), source: 'reconciliation' }),
    tx({ id: 't1', category: 'transfer', amount: makeMoney('BHD', 99000) }),
    tx({ id: 'fx', category: 'debit_spending', amount: makeMoney('USD', 5000) }),
  ];

  assert.deepEqual(summarizeAssetsHistoryTiles(scoped, 'BHD'), {
    billsPaid: 12.5,
    debitSpending: 3.45,
  });
});

test('summarizeAllBalanceActivity includes Mortgage/Auto/Personal/Card and distinguishes confirmed, partial, and unavailable principal', () => {
  const debts = [
    debt({ id: 'cc-1', category: 'Credit card', balance: 800 }),
    debt({ id: 'pl-1', category: 'Personal loan', balance: 4000 }),
    debt({ id: 'auto-1', category: 'Auto loan', balance: 15000 }),
    debt({ id: 'mort-1', category: 'Mortgage', balance: 200000 }),
    debt({ id: 'paid-1', category: 'Credit card', balance: 0 }),
  ];

  // 1. Confirmed: all payment rows carry explicit principalAmount
  const confirmedTxs = [
    tx({
      id: 'p-mort',
      accountId: 'mort-1',
      category: 'payment',
      amount: makeMoney('USD', 200000),
      principalAmount: makeMoney('USD', 80000),
    }),
    tx({
      id: 'p-auto',
      accountId: 'auto-1',
      category: 'payment',
      amount: makeMoney('USD', 45000),
      principalAmount: makeMoney('USD', 39000),
    }),
    tx({
      id: 'c-cc',
      accountId: 'cc-1',
      category: 'purchase',
      amount: makeMoney('USD', 10000),
    }),
    tx({
      id: 'p-pending',
      accountId: 'pl-1',
      category: 'payment',
      amount: makeMoney('USD', 30000),
      isPending: true,
    }),
  ];

  assert.deepEqual(
    summarizeAllBalanceActivity({
      month: '2026-11',
      transactions: confirmedTxs,
      debts,
      archivedPaidOffDebtIds: ['paid-1'],
      currencyCode: 'USD',
    }),
    {
      totalPayments: 2450,
      appliedPrincipal: 1190,
      principalStatus: 'confirmed',
      netBalanceChange: -1090, // -800 - 390 + 100
      hasActiveDebt: true,
    },
  );

  // 2. Partial: mixed allocated & unallocated payments (never infers principal from payment total)
  const partialTxs = [
    tx({
      id: 'p-mort',
      accountId: 'mort-1',
      category: 'payment',
      amount: makeMoney('USD', 200000),
      principalAmount: makeMoney('USD', 80000),
    }),
    tx({
      id: 'p-cc-unalloc',
      accountId: 'cc-1',
      category: 'payment',
      amount: makeMoney('USD', 25000),
    }),
  ];

  assert.deepEqual(
    summarizeAllBalanceActivity({
      month: '2026-11',
      transactions: partialTxs,
      debts,
      currencyCode: 'USD',
    }),
    {
      totalPayments: 2250,
      appliedPrincipal: 800,
      principalStatus: 'partial',
      netBalanceChange: -1050, // -800 (mort principal) - 250 (cc full payment)
      hasActiveDebt: true,
    },
  );

  // 3. Unavailable: payments exist without principalAmount, or no payments; Mortgage unallocated reduces balance by 0
  const unavailableTxs = [
    tx({
      id: 'p-mort-unalloc',
      accountId: 'mort-1',
      category: 'payment',
      amount: makeMoney('USD', 200000),
    }),
    tx({
      id: 'p-pl-unalloc',
      accountId: 'pl-1',
      category: 'payment',
      amount: makeMoney('USD', 30000),
    }),
  ];

  assert.deepEqual(
    summarizeAllBalanceActivity({
      month: '2026-11',
      transactions: unavailableTxs,
      debts: [debt({ id: 'paid-1', category: 'Credit card', balance: 0 }), debts[1], debts[3]],
      archivedPaidOffDebtIds: ['paid-1'],
      currencyCode: 'USD',
    }),
    {
      totalPayments: 2300,
      appliedPrincipal: 0,
      principalStatus: 'unavailable',
      netBalanceChange: -300, // Mortgage unallocated payment does not guess principal; Personal loan reduces by 300
      hasActiveDebt: true,
    },
  );

  assert.equal(
    summarizeAllBalanceActivity({
      month: '2026-11',
      transactions: [],
      debts: [debt({ id: 'paid-1', category: 'Credit card', balance: 0 })],
      archivedPaidOffDebtIds: ['paid-1'],
    }).hasActiveDebt,
    false,
  );
});

test('resolveHomeHeroState covers Assets/All titles, not-set states, status pills, and 7-segment buffer clamping', () => {
  const emptyNetWorth = calculateNetWorth({ cashAccounts: [], debts: [], currencyCode: 'USD' });
  const cashOnlyNetWorth = { ...emptyNetWorth, totalAssets: 4200, liquidCash: 4200, assetCount: 1 };
  const investOnlyNetWorth = { ...emptyNetWorth, totalAssets: 15000, liquidCash: 0, nonLiquidAssets: 15000, assetCount: 1 };
  const bothNetWorth = { totalAssets: 10000, liquidCash: 4000, nonLiquidAssets: 6000, totalDebt: 2500, netWorth: 7500, assetCount: 2, activeDebtCount: 1 };

  const surplus50 = { safeToSpend: 2500, netSigned: 2500, shortfallAmount: 0, status: 'surplus', bufferPercent: 50 };
  const tightZero = { safeToSpend: 0, netSigned: 0, shortfallAmount: 0, status: 'tight', bufferPercent: 0 };
  const shortfall = { safeToSpend: 0, netSigned: -200, shortfallAmount: 200, status: 'shortfall', bufferPercent: 0 };
  const unavail = { safeToSpend: 0, netSigned: 0, shortfallAmount: 0, status: 'unavailable', bufferPercent: null };

  assert.deepEqual(
    resolveHomeHeroState({
      trackingMode: 'assets',
      netWorthSummary: emptyNetWorth,
      hasAssetAccounts: false,
      hasActiveDebt: false,
      safeToSpendDisplay: unavail,
      incomeConfigured: false,
    }),
    {
      title: 'Total Cash',
      subtitle: 'Cash & Assets',
      amount: null,
      isNotSet: true,
      statusPill: 'NO INCOME',
      bufferPercent: null,
      segmentFillCount: 0,
    },
  );

  assert.deepEqual(
    resolveHomeHeroState({
      trackingMode: 'assets',
      netWorthSummary: investOnlyNetWorth,
      hasAssetAccounts: true,
      hasActiveDebt: false,
      hasLiquidAccounts: false,
      safeToSpendDisplay: surplus50,
      incomeConfigured: true,
    }),
    {
      title: 'Total Assets',
      subtitle: 'Cash & Assets',
      amount: 15000,
      isNotSet: false,
      statusPill: 'AVAILABLE',
      bufferPercent: 50,
      segmentFillCount: 4, // round(0.5 * 7) = 4
    },
  );

  assert.deepEqual(
    resolveHomeHeroState({
      trackingMode: 'assets',
      netWorthSummary: cashOnlyNetWorth,
      hasAssetAccounts: true,
      hasActiveDebt: false,
      safeToSpendDisplay: { ...surplus50, bufferPercent: 140 },
      incomeConfigured: true,
    }),
    {
      title: 'Total Cash',
      subtitle: 'Cash & Assets',
      amount: 4200,
      isNotSet: false,
      statusPill: 'AVAILABLE',
      bufferPercent: 140,
      segmentFillCount: 7,
    },
  );

  assert.deepEqual(
    resolveHomeHeroState({
      trackingMode: 'all',
      netWorthSummary: bothNetWorth,
      hasAssetAccounts: true,
      hasActiveDebt: true,
      safeToSpendDisplay: tightZero,
      incomeConfigured: true,
    }),
    {
      title: 'Net Worth',
      subtitle: 'Assets & Debt',
      amount: 7500,
      isNotSet: false,
      statusPill: 'TIGHT',
      bufferPercent: 0,
      segmentFillCount: 0,
    },
  );

  assert.equal(
    resolveHomeHeroState({
      trackingMode: 'all',
      netWorthSummary: { ...emptyNetWorth, totalDebt: 3200, activeDebtCount: 1 },
      hasAssetAccounts: false,
      hasActiveDebt: true,
      safeToSpendDisplay: shortfall,
      incomeConfigured: true,
    }).title,
    'Total Debt',
  );

  assert.equal(
    resolveHomeHeroState({
      trackingMode: 'all',
      netWorthSummary: emptyNetWorth,
      hasAssetAccounts: false,
      hasActiveDebt: false,
      safeToSpendDisplay: unavail,
      incomeConfigured: true,
    }).statusPill,
    'UNAVAILABLE',
  );
});

test('resolveAccountsHeroState implements V2.1 132px 3-row hero contract', () => {
  const both = { totalAssets: 12000, liquidCash: 5000, nonLiquidAssets: 7000, totalDebt: 4500, netWorth: 7500, assetCount: 2, activeDebtCount: 3 };
  assert.deepEqual(
    resolveAccountsHeroState({ trackingMode: 'all', activeFilter: 'All', netWorthSummary: both }),
    {
      title: 'Net Worth',
      amount: 7500,
      leftMeta: 'Assets $12,000.00 · Debt $4,500.00',
      rightMeta: '3 debt · 2 asset',
    },
  );

  assert.deepEqual(
    resolveAccountsHeroState({
      trackingMode: 'all',
      activeFilter: 'All',
      netWorthSummary: { ...both, totalDebt: 0, netWorth: 12000, activeDebtCount: 0 },
    }),
    { title: 'Total Assets', amount: 12000, leftMeta: null, rightMeta: '2 asset' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({
      trackingMode: 'all',
      activeFilter: 'All',
      netWorthSummary: { ...both, totalAssets: 0, liquidCash: 0, nonLiquidAssets: 0, netWorth: -4500, assetCount: 0 },
    }),
    { title: 'Total Debt', amount: 4500, leftMeta: null, rightMeta: '3 debt' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({ trackingMode: 'all', activeFilter: 'Cash & Assets', netWorthSummary: both }),
    { title: 'Total Assets', amount: 12000, leftMeta: null, rightMeta: '2 asset' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({ trackingMode: 'assets', activeFilter: 'All', netWorthSummary: both }),
    { title: 'Total Assets', amount: 12000, leftMeta: null, rightMeta: '2 asset' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({ trackingMode: 'debt', activeFilter: 'All', netWorthSummary: both }),
    { title: 'Total Debt', amount: 4500, leftMeta: null, rightMeta: '3 debt' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({ trackingMode: 'all', activeFilter: 'Paid Off', netWorthSummary: both, paidOffCount: 2, paidOffBalance: 0 }),
    { title: 'Paid Off', amount: 0, leftMeta: null, rightMeta: '2 paid off' },
  );

  assert.deepEqual(
    resolveAccountsHeroState({
      trackingMode: 'all',
      activeFilter: 'Auto loan',
      netWorthSummary: both,
      categoryDebtBalance: 3100,
      categoryDebtCount: 1,
    }),
    { title: 'Auto loan', amount: 3100, leftMeta: null, rightMeta: '1 debt' },
  );
});

test('resolveProgressOutflowState handles Month thresholds and Year/Lifetime recorded outflow', () => {
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 4000, incomeConfigured: true, cashOutflow: 2000 }),
    { period: 'month', recordedOutflow: 2000, planMargin: 2000, outflowPercent: 50, tone: 'green' },
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 4000, incomeConfigured: true, cashOutflow: 3000 }),
    { period: 'month', recordedOutflow: 3000, planMargin: 1000, outflowPercent: 75, tone: 'amber' },
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 4000, incomeConfigured: true, cashOutflow: 4400 }),
    { period: 'month', recordedOutflow: 4400, planMargin: -400, outflowPercent: 110, tone: 'red' },
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 7840, incomeConfigured: true, cashOutflow: 11075.26, debtPayments: 4000 }),
    { period: 'month', recordedOutflow: 11075.26, planMargin: -3235.26, outflowPercent: 141, tone: 'paydown' },
  );
  assert.equal(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 7840, incomeConfigured: true, cashOutflow: 11075.26, debtPayments: 1000 }).tone,
    'red',
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'month', plannedMonthlyIncome: 0, incomeConfigured: false, cashOutflow: 500 }),
    { period: 'month', recordedOutflow: 500, planMargin: -500, outflowPercent: null, tone: null },
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'year', plannedMonthlyIncome: 4000, incomeConfigured: true, cashOutflow: 24000 }),
    { period: 'year', recordedOutflow: 24000, planMargin: null, outflowPercent: null, tone: null },
  );
  assert.deepEqual(
    resolveProgressOutflowState({ period: 'lifetime', plannedMonthlyIncome: 4000, incomeConfigured: true, cashOutflow: 91000 }),
    { period: 'lifetime', recordedOutflow: 91000, planMargin: null, outflowPercent: null, tone: null },
  );
});

test('Day-1 and Focus-switching fixtures preserve non-destructive isolation across modes', () => {
  // Fixture 1: Fresh Day-1 Assets (no income, no accounts)
  {
    const configured = isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 0, additionalIncomes: [], incomeExplicitZero: false });
    const sts = resolveSafeToSpendDisplay(
      calculateSafeToSpendSummary({ monthlyIncome: 0, billsAndDebtCommitments: 0, currencyCode: 'USD' }),
      configured,
      'USD',
    );
    const nw = calculateNetWorth({ cashAccounts: [], debts: [], currencyCode: 'USD' });
    const hero = resolveHomeHeroState({ trackingMode: 'assets', netWorthSummary: nw, hasAssetAccounts: false, hasActiveDebt: false, safeToSpendDisplay: sts, incomeConfigured: configured });
    assert.equal(configured, false);
    assert.equal(sts.status, 'unavailable');
    assert.equal(hero.isNotSet, true);
    assert.equal(hero.statusPill, 'NO INCOME');
  }

  // Fixture 2: Day-1 Assets with explicit $0.00 income + checking account
  {
    const configured = isIncomeConfigured({ primaryIncomeAmount: 0, primaryMonthlyIncome: 0, additionalIncomes: [], incomeExplicitZero: true });
    const sts = resolveSafeToSpendDisplay(
      calculateSafeToSpendSummary({ monthlyIncome: 0, billsAndDebtCommitments: 100, currencyCode: 'USD' }),
      configured,
      'USD',
    );
    const nw = calculateNetWorth({
      cashAccounts: [{ id: 'chk', name: 'Checking', accountType: 'checking', balance: 600, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }],
      debts: [],
      currencyCode: 'USD',
    });
    const hero = resolveHomeHeroState({ trackingMode: 'assets', netWorthSummary: nw, hasAssetAccounts: true, hasActiveDebt: false, hasLiquidAccounts: true, safeToSpendDisplay: sts, incomeConfigured: configured });
    assert.equal(hero.title, 'Total Cash');
    assert.equal(hero.amount, 600);
    assert.equal(hero.statusPill, 'SHORTFALL');
  }

  // Fixture 3: Assets-only with non-liquid investment account
  {
    const nw = calculateNetWorth({
      cashAccounts: [{ id: 'inv', name: 'Brokerage', accountType: 'investment_asset', balance: 18000, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }],
      debts: [],
      currencyCode: 'USD',
    });
    const sts = resolveSafeToSpendDisplay(
      calculateSafeToSpendSummary({ monthlyIncome: 5000, billsAndDebtCommitments: 1500, currencyCode: 'USD' }),
      true,
      'USD',
    );
    const hero = resolveHomeHeroState({ trackingMode: 'assets', netWorthSummary: nw, hasAssetAccounts: true, hasActiveDebt: false, hasLiquidAccounts: false, safeToSpendDisplay: sts, incomeConfigured: true });
    assert.equal(hero.title, 'Total Assets');
    assert.equal(hero.amount, 18000);
  }

  // Fixture 4: Day-1 All (empty -> debt-only -> both)
  {
    const nwEmpty = calculateNetWorth({ cashAccounts: [], debts: [], currencyCode: 'USD' });
    const nwDebtOnly = calculateNetWorth({ cashAccounts: [], debts: [debt({ id: 'c1', balance: 1200 })], currencyCode: 'USD' });
    const sts = resolveSafeToSpendDisplay(calculateSafeToSpendSummary({ monthlyIncome: 4000, billsAndDebtCommitments: 1000, currencyCode: 'USD' }), true, 'USD');
    assert.equal(resolveHomeHeroState({ trackingMode: 'all', netWorthSummary: nwEmpty, hasAssetAccounts: false, hasActiveDebt: false, safeToSpendDisplay: sts, incomeConfigured: true }).isNotSet, true);
    assert.equal(resolveHomeHeroState({ trackingMode: 'all', netWorthSummary: nwDebtOnly, hasAssetAccounts: false, hasActiveDebt: true, safeToSpendDisplay: sts, incomeConfigured: true }).title, 'Total Debt');
  }

  // Fixture 5: Focus-switching All -> Assets -> All preserves records and isolates Assets metrics
  {
    const debts = [
      debt({ id: 'c1', category: 'Credit card', balance: 900, minimumPayment: 35 }),
      debt({ id: 'm1', category: 'Mortgage', balance: 200000, minimumPayment: 1600, dueDay: 1 }),
    ];
    const cashAccounts = [{ id: 'chk', name: 'Checking', accountType: 'checking', balance: 5000, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }];
    const recurringBills = [
      bill({ id: 'b-util', paymentMethod: 'debit', category: 'utilities' }),
      bill({ id: 'b-mort', paymentMethod: 'debit', category: 'housing' }),
      bill({ id: 'b-card', paymentMethod: 'credit', creditAccountId: 'c1', category: 'subscription' }),
    ];
    const pairings = { m1: { status: 'linked', billId: 'b-mort', canonical: true } };
    const txs = [
      tx({ id: 'd1', category: 'debit_spending', amount: makeMoney('USD', 4500) }),
      tx({ id: 'bill:b-util:2026-11', category: 'debit_bill', amount: makeMoney('USD', 8000), source: 'recurring_bill' }),
      tx({ id: 'bill:b-mort:2026-11', category: 'debit_bill', amount: makeMoney('USD', 160000), source: 'recurring_bill' }),
      tx({ id: 'bill:b-card:2026-11', category: 'debit_bill', amount: makeMoney('USD', 1500), source: 'recurring_bill' }),
      tx({ id: 'p-m1', accountId: 'm1', category: 'payment', amount: makeMoney('USD', 160000), principalAmount: makeMoney('USD', 60000) }),
    ];

    const assetsTxs = filterTransactionsForFocus(txs, 'assets', { debts, recurringBills, loanBillPairingByDebtId: pairings, currencyCode: 'USD' });
    assert.deepEqual(summarizeAssetsHistoryTiles(assetsTxs, 'USD'), { billsPaid: 80, debitSpending: 45 });
    assert.equal(selectDebtPlanCommitment([], 200, 'USD').total, 0);

    const allTxs = filterTransactionsForFocus(txs, 'all', { debts, recurringBills, loanBillPairingByDebtId: pairings, currencyCode: 'USD' });
    assert.equal(allTxs.length, 5);
    assert.equal(summarizeAllBalanceActivity({ month: '2026-11', transactions: allTxs, debts, currencyCode: 'USD' }).appliedPrincipal, 600);
    assert.equal(calculateNetWorth({ cashAccounts, debts, currencyCode: 'USD' }).netWorth, -195900);
  }

  // Fixture 6: Focus-switching Debt -> All -> Debt isolates Debt Accounts hero without mutating assets
  {
    const nw = calculateNetWorth({
      cashAccounts: [{ id: 'chk', name: 'Checking', accountType: 'checking', balance: 3000, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' }],
      debts: [debt({ id: 'c1', category: 'Credit card', balance: 1200 })],
      currencyCode: 'USD',
    });
    assert.equal(resolveAccountsHeroState({ trackingMode: 'debt', activeFilter: 'All', netWorthSummary: nw }).title, 'Total Debt');
    assert.equal(resolveAccountsHeroState({ trackingMode: 'all', activeFilter: 'All', netWorthSummary: nw }).title, 'Net Worth');
    assert.equal(resolveAccountsHeroState({ trackingMode: 'debt', activeFilter: 'All', netWorthSummary: nw }).title, 'Total Debt');
  }
});

test('scopedCardLayoutOwnerKey keeps Debt on baseOwner and scopes Assets/All', () => {
  assert.equal(scopedCardLayoutOwnerKey('user-123', 'debt'), 'user-123');
  assert.equal(scopedCardLayoutOwnerKey('user-123', 'assets'), 'user-123:assets');
  assert.equal(scopedCardLayoutOwnerKey('user-123', 'all'), 'user-123:all');
});

test('resetAllFocusCardLayouts clears Debt, Assets, and All card layouts without cross-mode bleed', async () => {
  const values = new Map();
  const store = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
  };
  const baseOwner = 'owner-focus-test';
  const debtOwner = scopedCardLayoutOwnerKey(baseOwner, 'debt');
  const assetsOwner = scopedCardLayoutOwnerKey(baseOwner, 'assets');
  const allOwner = scopedCardLayoutOwnerKey(baseOwner, 'all');

  await saveTabCardLayout(debtOwner, 'home', { order: ['payoff', 'hero'] }, store);
  await saveTabCardLayout(assetsOwner, 'home', { order: ['cashflow', 'goals'] }, store);
  await saveTabCardLayout(allOwner, 'home', { order: ['net_worth', 'payoff'] }, store);

  assert.deepEqual((await loadTabCardLayout(debtOwner, 'home', store)).order, ['payoff', 'hero']);
  assert.deepEqual((await loadTabCardLayout(assetsOwner, 'home', store)).order, ['cashflow', 'goals']);
  assert.deepEqual((await loadTabCardLayout(allOwner, 'home', store)).order, ['net_worth', 'payoff']);

  await resetAllFocusCardLayouts(baseOwner, store);

  assert.deepEqual((await loadTabCardLayout(debtOwner, 'home', store)).order, []);
  assert.deepEqual((await loadTabCardLayout(assetsOwner, 'home', store)).order, []);
  assert.deepEqual((await loadTabCardLayout(allOwner, 'home', store)).order, []);
});

test('subscribeIncomeExplicitZero notifies subscribers and concurrent trackingMode/incomeExplicitZero saves do not interfere', async () => {
  const values = new Map();
  let releaseModeWrite;
  const modeGate = new Promise(resolve => {
    releaseModeWrite = resolve;
  });
  const store = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => {
      if (key.startsWith('tracking-mode.')) await modeGate;
      values.set(key, value);
    },
  };
  const owner = 'owner-concurrent-test';
  const seen = [];
  const unsubscribe = subscribeIncomeExplicitZero(owner, value => seen.push(value));

  const modePromise = saveTrackingMode(owner, 'assets', store);
  await saveIncomeExplicitZero(owner, true, store);
  assert.equal(await loadIncomeExplicitZero(owner, store), true);
  assert.deepEqual(seen, [true]);

  releaseModeWrite();
  await modePromise;
  assert.equal(await loadTrackingMode(owner, store), 'all');

  unsubscribe();
  await saveIncomeExplicitZero(owner, false, store);
  assert.equal(await loadIncomeExplicitZero(owner, store), false);
  assert.deepEqual(seen, [true]);
});
