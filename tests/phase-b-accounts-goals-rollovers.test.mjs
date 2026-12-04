import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateEmergencyFundRunway,
  calculateGoalProjection,
  calculateNetWorth,
  validateCashAccount,
  validateSavingsGoal,
} from '../src/finance/cash-accounts.ts';
import {
  classifyCategoryDirection,
  isNonSpendingTransferCategory,
  validateLedgerTransaction,
} from '../src/finance/ledger.ts';
import {
  calculateCategoryBreakdown,
  calculateMonthlyCategoryRollovers,
  calculateSafeExtraToday,
  calculateSafeToSpendSummary,
  resolveCategoryRolloverSetting,
  summarizeMonthlyExpenses,
  summarizeSinglePurchases,
} from '../src/finance/budget.ts';
import { validateStoredAmounts } from '../src/debt-storage-domain.ts';
import { calculateMonthlyCashflowTrends, calculateZeroDebtMilestones } from '../src/finance/progress.ts';
import {
  decodeCashAccountRow,
  decodeSavingsGoalRow,
  decodeTransactionRow,
  encodeCashAccountRow,
  encodeSavingsGoalRow,
  encodeTransactionRow,
} from '../src/finance/storage-domain.ts';
import { createNativeBackup, createRestorePlan, parseNativeBackup } from '../src/finance/backup.ts';
import { makeMoney } from '../src/finance/money.ts';

function sampleOnboardingData(debts = []) {
  return {
    version: 1,
    userId: 'user-1',
    householdId: 'hh-1',
    countryCode: 'US',
    currencyCode: 'USD',
    currentStage: 'home',
    selectedPlan: 'premium',
    homeStatus: 'Rent',
    vehicleStatus: 'None',
    signupCompleted: true,
    onboardingCompleted: true,
    managesWithPartner: null,
    worksWithProfessional: null,
    consideredBeforeAi: null,
    goals: ['Reduce stress'],
    primaryIncomeName: 'Salary',
    primaryIncomeAmount: 6000,
    primaryPayFrequency: 'monthly',
    primaryMonthlyIncome: 6000,
    additionalIncomes: [],
    monthlyEssentials: 0,
    monthlyIncome: 6000,
    monthlyDebtPayments: 0,
    debts,
    strategy: 'avalanche',
    extraMonthlyPayment: 0,
    referralSource: 'Search',
    notifications: {
      upcomingReminders: true,
      overdueAlerts: true,
      milestonesAndProgress: true,
      permissionRequested: false,
      osPermissionStatus: 'undetermined',
    },
    updatedAt: '2026-10-15T12:00:00.000Z',
    completedAt: '2026-10-15T12:00:00.000Z',
    householdTimeZone: 'America/Los_Angeles',
    variableCategoryCaps: { other_spending: 300 },
    variableCategoryRollovers: { other_spending: { enabled: true, startMonth: '2026-09' } },
  };
}

function cashAcc(overrides = {}) {
  return {
    id: overrides.id ?? 'cash-1',
    name: overrides.name ?? 'Main Checking',
    accountType: overrides.accountType ?? 'checking',
    balance: overrides.balance ?? 2000,
    institution: overrides.institution ?? null,
    note: overrides.note ?? null,
    apy: overrides.apy ?? null,
    lastReconciledAt: overrides.lastReconciledAt ?? null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    serverVersion: overrides.serverVersion ?? 1,
  };
}

function goalItem(overrides = {}) {
  return {
    id: overrides.id ?? 'goal-1',
    name: overrides.name ?? 'Emergency Fund',
    category: overrides.category ?? 'emergency_fund',
    targetAmount: overrides.targetAmount ?? 6000,
    savedAmount: overrides.savedAmount ?? 1500,
    monthlyContributionTarget: overrides.monthlyContributionTarget ?? 500,
    targetDate: overrides.targetDate ?? null,
    linkedCashAccountId: overrides.linkedCashAccountId ?? null,
    active: overrides.active ?? true,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    serverVersion: overrides.serverVersion ?? 1,
  };
}

function billItem(overrides = {}) {
  return {
    id: overrides.id ?? 'bill-1',
    name: overrides.name ?? 'Rent',
    amount: overrides.amount ?? makeMoney('USD', 150000),
    category: overrides.category ?? 'housing',
    dueDay: overrides.dueDay ?? 1,
    paymentMethod: overrides.paymentMethod ?? 'debit',
    creditAccountId: null,
    active: overrides.active ?? true,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
  };
}

function txItem(overrides = {}) {
  return {
    id: overrides.id ?? 'tx-1',
    accountId: overrides.accountId === undefined ? null : overrides.accountId,
    cashAccountId: overrides.cashAccountId ?? null,
    toCashAccountId: overrides.toCashAccountId ?? null,
    savingsGoalId: overrides.savingsGoalId ?? null,
    date: overrides.date ?? '2026-10-10',
    appliesToDate: overrides.appliesToDate ?? null,
    amount: overrides.amount ?? makeMoney('USD', 10000),
    category: overrides.category ?? 'debit_spending',
    payee: overrides.payee ?? 'Store',
    source: overrides.source ?? 'manual',
    reconciled: false,
    createdAt: '2026-10-10T12:00:00.000Z',
    updatedAt: '2026-10-10T12:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    isPending: overrides.isPending ?? false,
  };
}

test('Net Worth & Emergency Fund Runway exclude archived debts and separate liquid vs investment assets', () => {
  const accounts = [
    cashAcc({ id: 'chk', accountType: 'checking', balance: 2500 }),
    cashAcc({ id: 'sav', accountType: 'savings', balance: 5000 }),
    cashAcc({ id: 'inv', accountType: 'investment_asset', balance: 10000 }),
  ];
  const debts = [
    { id: 'cc-1', name: 'Card', category: 'Credit card', balance: 1500, originalBalance: 2000, apr: 19, minimumPayment: 100, dueDay: 15, creditLimit: 5000 },
    { id: 'old-1', name: 'Old Paid', category: 'Personal loan', balance: 500, originalBalance: 500, apr: 0, minimumPayment: 50, dueDay: 1, creditLimit: null },
  ];
  const nw = calculateNetWorth({ cashAccounts: accounts, debts, archivedPaidOffDebtIds: ['old-1'], currencyCode: 'USD' });
  assert.equal(nw.liquidCash, 7500);
  assert.equal(nw.nonLiquidAssets, 10000);
  assert.equal(nw.totalAssets, 17500);
  assert.equal(nw.totalDebt, 1500);
  assert.equal(nw.netWorth, 16000);
  assert.equal(nw.activeDebtCount, 1);

  const bills = [
    billItem({ id: 'b-rent', amount: makeMoney('USD', 140000) }),
    billItem({ id: 'b-ins', amount: makeMoney('USD', 60000), category: 'insurance' }),
  ];
  // Annual insurance = $600 / 12 = $50/mo -> monthly core = 1400 + 50 + 100 debt min = $1550
  const runway = calculateEmergencyFundRunway({
    cashAccounts: accounts,
    recurringBills: bills,
    debts,
    archivedPaidOffDebtIds: ['old-1'],
    irregularBillScheduleByBillId: { 'b-ins': { frequency: 'annual', anchorMonth: '2026-01' } },
    currencyCode: 'USD',
  });
  assert.equal(runway.status, 'available');
  assert.equal(runway.liquidCash, 7500);
  assert.equal(runway.monthlyCoreEssentials, 1550);
  assert.equal(runway.runwayMonths, 4.8);
});

test('Savings goal projections & validation', () => {
  const goal = goalItem({ targetAmount: 6000, savedAmount: 1500, monthlyContributionTarget: 500, targetDate: '2027-07-01' });
  validateSavingsGoal(goal, 'USD');
  const proj = calculateGoalProjection(goal, '2026-10-15', 'USD');
  assert.equal(proj.remainingAmount, 4500);
  assert.equal(proj.progressPercent, 25);
  assert.equal(proj.monthsToTargetByContribution, 9);
  assert.equal(proj.requiredMonthlyByTargetDate, 500);
  assert.equal(proj.isComplete, false);

  assert.throws(() => validateCashAccount(cashAcc({ name: '   ' }), 'USD'), /name/i);
  assert.throws(() => validateCashAccount(cashAcc({ apy: 120 }), 'USD'), /APY/i);
  assert.throws(() => validateSavingsGoal(goalItem({ targetAmount: 0 }), 'USD'), /positive/i);
});

test('Internal transfers and goal transactions validate invariants and are excluded from spending & trends', () => {
  const transfer = txItem({
    id: 'tx-xfer',
    category: 'transfer',
    cashAccountId: 'chk',
    toCashAccountId: 'sav',
    amount: makeMoney('USD', 50000),
    date: '2026-10-12',
  });
  validateLedgerTransaction(transfer);
  assert.equal(classifyCategoryDirection(transfer.category), 'cash_only');
  assert.equal(isNonSpendingTransferCategory(transfer.category), true);

  assert.throws(
    () => validateLedgerTransaction({ ...transfer, toCashAccountId: 'chk' }),
    /distinct cashAccountId and toCashAccountId/i,
  );
  assert.throws(
    () => validateLedgerTransaction(txItem({ category: 'goal_contribution', savingsGoalId: null })),
    /savingsGoalId/i,
  );

  const debitSpend = txItem({ id: 'tx-groceries', category: 'debit_spending', amount: makeMoney('USD', 12000), date: '2026-10-14', payee: 'Market' });
  const goalContrib = txItem({ id: 'tx-goal', category: 'goal_contribution', cashAccountId: 'chk', savingsGoalId: 'goal-1', amount: makeMoney('USD', 40000), date: '2026-10-15' });
  const allTxs = [transfer, debitSpend, goalContrib];

  const expenses = summarizeMonthlyExpenses({ month: '2026-10', currencyCode: 'USD', transactions: allTxs });
  assert.equal(expenses.cashOutflow, 120);
  const singles = summarizeSinglePurchases(allTxs, '2026-10', 'USD');
  assert.equal(singles.total, 120);

  const trends = calculateMonthlyCashflowTrends({ months: ['2026-10'], monthlyIncome: 3000, transactions: allTxs, currencyCode: 'USD' });
  assert.equal(trends[0].spending, 120);
  const zeroMilestones = calculateZeroDebtMilestones({ trends, transactions: allTxs, recurringBills: [], monthlyIncome: 3000, currentMonth: '2026-10' });
  assert.ok(zeroMilestones.some(m => m.id === 'positive_cashflow_streak' && m.currentValue === 1));
});

test('Opt-in variable category rollovers carry unused caps forward and floor overspends at 0', () => {
  const txs = [
    txItem({ id: 'sep-1', date: '2026-09-08', amount: makeMoney('USD', 12000) }),
    txItem({ id: 'oct-1', date: '2026-10-08', amount: makeMoney('USD', 29000) }),
  ];
  const nov = calculateMonthlyCategoryRollovers({
    targetMonth: '2026-11',
    variableCategoryCaps: { other_spending: 200, subscription: 50 },
    variableCategoryRollovers: {
      other_spending: { enabled: true, startMonth: '2026-09' },
      subscription: { enabled: false },
    },
    transactions: txs,
    currencyCode: 'USD',
  });
  const oct = calculateMonthlyCategoryRollovers({
    targetMonth: '2026-10',
    variableCategoryCaps: { other_spending: 200 },
    variableCategoryRollovers: { other_spending: { enabled: true, startMonth: '2026-09' } },
    transactions: txs,
    currencyCode: 'USD',
  });
  assert.equal(oct.other_spending.carryover, 80);
  assert.equal(oct.other_spending.effectiveCap, 280);
  assert.equal(nov.other_spending.carryover, 0);
  assert.equal(nov.other_spending.effectiveCap, 200);
  assert.equal(nov.subscription.rolloverEnabled, false);
  assert.equal(nov.subscription.carryover, 0);

  // Over 13+ months, carry continues accumulating without dropping old months
  const multiYear = calculateMonthlyCategoryRollovers({
    targetMonth: '2027-01', // 16 months from 2025-09 (2025-09 .. 2026-12 = 16 months)
    variableCategoryCaps: { other_spending: 100 },
    variableCategoryRollovers: { other_spending: { enabled: true, startMonth: '2025-09' } },
    transactions: [],
    currencyCode: 'USD',
  });
  assert.equal(multiYear.other_spending.carryover, 1600);
  assert.equal(multiYear.other_spending.effectiveCap, 1700);

  // Strict boolean check rejects string "false" coercion and validator rejects unknown fields
  assert.equal(resolveCategoryRolloverSetting({ enabled: 'false' }).enabled, false);
  assert.throws(
    () => validateStoredAmounts({ ...sampleOnboardingData(), variableCategoryRollovers: { other_spending: { enabled: true, extraKey: 1 } } }),
    /Invalid category rollover fields/i,
  );
});

test('Safe to Spend & calculateSafeExtraToday avoid double-counting bills and reserve goal targets', () => {
  const sts = calculateSafeToSpendSummary({
    monthlyIncome: 5000,
    billsAndDebtCommitments: 2000,
    categoryCommitmentsByKey: { subscription: 40 },
    variableCategoryCaps: { subscription: 100, other_spending: 300 },
    rolloverSummaries: {
      other_spending: { categoryKey: 'other_spending', baseCap: 300, carryover: 50, effectiveCap: 350, rolloverEnabled: true, startMonth: '2026-09' },
    },
    actualSpendingByKey: { other_spending: 320 },
    goalContributionsTotal: 400,
    currencyCode: 'USD',
  });
  assert.equal(sts.incrementalCaps, 360);
  assert.equal(sts.capOverage, 0);
  assert.equal(sts.safeToSpend, 2240);
  assert.equal(sts.status, 'surplus');

  const safeExtra = calculateSafeExtraToday({
    remainingMonthlyCashflow: 1200,
    unsettled14dObligations: 300,
    variableCapOverage: 50,
    goalContributions: 250,
    currencyCode: 'USD',
  });
  assert.equal(safeExtra.safeExtraAmount, 600);
});

test('Storage encoding and NativeBackup preserve cashAccounts, savingsGoals, rollovers, and transfer links', () => {
  const owner = { userId: 'user-1', householdId: 'hh-1', membershipVersion: '1', role: 'owner' };
  const acc = cashAcc({ id: 'chk-1', institution: 'Ally', apy: 4.1 });
  const decodedAcc = decodeCashAccountRow(encodeCashAccountRow(acc, 'user-1', 'hh-1', 'USD'), 'USD');
  assert.equal(decodedAcc.name, acc.name);
  assert.equal(decodedAcc.apy, 4.1);

  const goal = goalItem({ id: 'goal-1', targetDate: '2027-06-01', linkedCashAccountId: 'chk-1' });
  const decodedGoal = decodeSavingsGoalRow(encodeSavingsGoalRow(goal, 'user-1', 'hh-1', 'USD'), 'USD');
  assert.equal(decodedGoal.targetDate, '2027-06-01');
  assert.equal(decodedGoal.linkedCashAccountId, 'chk-1');

  const xfer = txItem({ id: 'tx-1', category: 'transfer', cashAccountId: 'chk-1', toCashAccountId: 'sav-1' });
  const decodedTx = decodeTransactionRow(encodeTransactionRow(xfer, 'user-1', 'hh-1'), 'USD');
  assert.equal(decodedTx.cashAccountId, 'chk-1');
  assert.equal(decodedTx.toCashAccountId, 'sav-1');

  const data = sampleOnboardingData();
  const backup = createNativeBackup({
    userId: 'user-1',
    householdId: 'hh-1',
    currency: 'USD',
    exportedAt: '2026-10-15T12:00:00.000Z',
    onboardingData: data,
    cashAccounts: [acc],
    savingsGoals: [goal],
    transactions: [xfer],
    recurringBills: [],
    reconciliationAnchors: [],
  }, owner);
  const parsed = parseNativeBackup(JSON.stringify(backup), owner);
  assert.equal(parsed.backup.cashAccounts?.length, 1);
  assert.equal(parsed.backup.savingsGoals?.length, 1);
  assert.equal(parsed.backup.onboardingData.variableCategoryRollovers?.other_spending?.enabled, true);

  const emptyCurrent = createNativeBackup({
    userId: 'user-1',
    householdId: 'hh-1',
    currency: 'USD',
    exportedAt: '2026-10-15T12:00:00.000Z',
    onboardingData: { ...data, variableCategoryCaps: undefined, variableCategoryRollovers: undefined },
    cashAccounts: [],
    savingsGoals: [],
    transactions: [],
    recurringBills: [],
    reconciliationAnchors: [],
  }, owner);
  const plan = createRestorePlan(parsed.backup, emptyCurrent, owner);
  assert.ok(plan.operations.some(op => op.domain === 'cashAccounts' && op.action === 'create'));
  assert.ok(plan.operations.some(op => op.domain === 'savingsGoals' && op.action === 'create'));
});

test('Separate spending limits round-trip with explicit categories and preserve legacy actuals', () => {
  const owner = { userId: 'user-1', householdId: 'hh-1', membershipVersion: '1', role: 'owner' };
  const recurringBills = [
    { ...billItem({ id: 'groceries-bill', category: 'other_bill', amount: makeMoney('USD', 11000) }), autoPost: false },
    { ...billItem({ id: 'shopping-bill', category: 'other_bill', amount: makeMoney('USD', 6000) }), autoPost: false },
  ];
  const transactions = [
    { ...txItem({ id: 'grocery-expense', category: 'debit_bill', amount: makeMoney('USD', 11000) }), memo: '[bill:groceries-bill]' },
    { ...txItem({ id: 'shopping-expense', category: 'debit_bill', amount: makeMoney('USD', 6000) }), memo: '[bill:shopping-bill]' },
    txItem({ id: 'legacy-cash', payee: 'Groceries', amount: makeMoney('USD', 2500) }),
    txItem({ id: 'legacy-credit', payee: 'Shopping', accountId: 'card-1', category: 'purchase', amount: makeMoney('USD', 5000) }),
  ];
  const data = {
    ...sampleOnboardingData([{
      id: 'card-1', name: 'Card', category: 'Credit card', balance: 50, apr: 18, minimumPayment: 25,
      dueDay: 15, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
    }]),
    variableCategoryCaps: { purchases: 350, 'custom:groceries': 500, 'custom:shopping': 200 },
    variableCategoryRollovers: {
      purchases: true,
      'custom:groceries': { enabled: true, startMonth: '2026-10' },
      'custom:shopping': { enabled: true, startMonth: '2026-10' },
    },
    recurringBillCategoryLabelByBillId: { 'groceries-bill': 'Groceries', 'shopping-bill': 'Shopping' },
  };
  const backup = createNativeBackup({
    userId: 'user-1', householdId: 'hh-1', currency: 'USD', exportedAt: '2026-10-15T12:00:00.000Z',
    onboardingData: data, transactions, recurringBills, reconciliationAnchors: [],
  }, owner);
  const restored = parseNativeBackup(JSON.stringify(backup), owner).backup;
  assert.deepEqual(restored.onboardingData.variableCategoryCaps, data.variableCategoryCaps);
  assert.deepEqual(restored.onboardingData.variableCategoryRollovers, data.variableCategoryRollovers);
  assert.deepEqual(restored.transactions, backup.transactions);

  const customCategoryLabelsByBillId = restored.onboardingData.recurringBillCategoryLabelByBillId;
  const expenseInputs = { currencyCode: 'USD', recurringBills: restored.recurringBills, customCategoryLabelsByBillId };
  const expenses = summarizeMonthlyExpenses({
    ...expenseInputs, month: '2026-10', transactions: [...restored.transactions, restored.transactions[0]],
  });
  const actuals = Object.fromEntries(expenses.categories.map(item => [item.categoryKey, item.amount]));
  assert.deepEqual(actuals, { 'custom:groceries': 110, 'custom:shopping': 60, other_spending: 25, charges: 50 });
  assert.equal(expenses.cashOutflow, 195);
  assert.equal(expenses.unpaidCharges, 50);
  const standaloneRow = encodeTransactionRow(transactions[2], owner.userId, owner.householdId);
  for (const category of ['groceries', 'shopping']) {
    assert.throws(() => decodeTransactionRow({ ...standaloneRow, category }, 'USD'), /Invalid transaction category/);
  }

  const categoryCommitments = calculateCategoryBreakdown({
    ...expenseInputs, monthlyIncome: 1500, monthlyDebtPlanPayment: 0,
  });
  const plan = calculateSafeToSpendSummary({
    currencyCode: 'USD', monthlyIncome: 1500, billsAndDebtCommitments: 170,
    categoryCommitmentsByKey: Object.fromEntries(categoryCommitments.map(item => [item.categoryKey, item.amount])),
    variableCategoryCaps: restored.onboardingData.variableCategoryCaps, actualSpendingByKey: actuals,
  });
  assert.equal(plan.incrementalCaps, 880);
  assert.equal(plan.safeToSpend, 450);

  const nextMonth = calculateMonthlyCategoryRollovers({
    ...expenseInputs, targetMonth: '2026-11', transactions: restored.transactions,
    variableCategoryCaps: restored.onboardingData.variableCategoryCaps,
    variableCategoryRollovers: restored.onboardingData.variableCategoryRollovers,
  });
  assert.equal(nextMonth['custom:groceries'].carryover, 390);
  assert.equal(nextMonth['custom:shopping'].carryover, 140);
  assert.equal(nextMonth.purchases.baseCap, 350);
});
