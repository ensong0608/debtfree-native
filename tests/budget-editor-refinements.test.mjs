import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  formatDayOrdinal,
  formatDueDateSummary,
  formatDueDayOfMonth,
} from '../src/finance/ordinals.ts';
import {
  buildMonthlyBudgetBreakdown,
  calculateBillMonthlyReserve,
  calculateBillMonthlyReserveSafe,
  calculateCategoryBreakdown,
  calculateMonthlyCashflow,
  formatBillFrequencyLabel,
  formatBudgetSubtypeLabel,
  getHousingBillBudgetSubtype,
  nextIrregularBillSchedules,
  isSupportedBillFrequency,
  resolveRecurringBillBudgetCategory,
  selectDebtPlanBreakdown,
  summarizeMonthlyExpenses,
  SUPPORTED_BILL_FREQUENCIES,
} from '../src/finance/budget.ts';
import { buildForecastPaydayWindows } from '../src/finance/forecast.ts';
import { validateStoredAmounts } from '../src/debt-storage-domain.ts';
import { createDefaultOnboardingData } from '../src/onboarding-domain.ts';
import { makeMoney, moneyFromMajor, moneyToMajor } from '../src/finance/money.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const readSrc = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('ending a recurring item uses one sheet and preserves outcome routing', () => {
  const source = readSrc('src/screens/BudgetScreen.tsx');
  const confirmStart = source.indexOf('title="End recurring item and remove future entries?"');
  const confirmEnd = source.indexOf('title="Remove income source?"', confirmStart);
  assert.ok(confirmStart >= 0 && confirmEnd > confirmStart);
  const confirm = source.slice(confirmStart, confirmEnd);

  assert.match(confirm, /onDeleteRecurringBill\(target\.bill\.id, target\.snapshotToken\)/);
  assert.match(confirm, /status === 'pending'\) \{\s*setEndBillResult\(\{\s*title: 'Removal pending confirmation',\s*summary: outcome\.message \?\? 'Server confirmation is still pending\.',\s*tone: 'warning'/);
  assert.match(confirm, /status === 'partial'\) \{\s*setEndBillResult\(\{\s*title: 'Removal incomplete',\s*summary: outcome\.message \?\? `\$\{outcome\.deletedTransactions\} of \$\{outcome\.totalTransactions\} future ledger items were confirmed deleted\. Some work remains\.`,\s*tone: 'warning'/);
  assert.match(confirm, /status === 'confirmed'\) \{\s*setEndBillResult\(\{\s*title: 'Recurring item ended',\s*summary: outcome\.message \?\? `\$\{outcome\.deletedTransactions\} future-cycle transaction\(s\) were confirmed deleted\. Recorded prepayments and their balance effects were preserved\.`,\s*tone: 'success'/);
  assert.match(confirm, /if \(shouldDismissRecurringBillEditor\(outcome\)\) \{\s*setShowAddBillModal\(false\);\s*setEditingBill\(null\);/);
  assert.match(confirm, /\.catch\(err => \{\s*setConfirmEndBill\(null\);\s*setAddBillError\(err instanceof Error \? err\.message : 'Unable to end this recurring item\.'\);/);
  assert.match(source, /visible=\{showAddBillModal \|\| endBillResult !== null\}\s*onClose=\{endBillResult \? closeEndBillResult : closeBillModal\}/);
  assert.match(source, /contentKey=\{endBillResult \? 'result' : 'editor'\}/);
  assert.match(source, /footer=\{endBillResult \? undefined :/);
  assert.match(source, /accessibilityLabel="Done"\s*onPress=\{closeEndBillResult\}/);
});

test('Budget + opens budget categories with Housing and Transportation submenus', () => {
  const budget = readSrc('src/screens/BudgetScreen.tsx');
  const account = readSrc('src/components/UnifiedAccountEditorModal.tsx');
  const categoryStart = budget.indexOf('const addBudgetCategories:');
  const housingStart = budget.indexOf('const housingBudgetCategories:', categoryStart);
  const transportationStart = budget.indexOf('const transportationBudgetCategories:', housingStart);
  const rowsEnd = budget.indexOf('const budgetAddRows', transportationStart);
  assert.ok(categoryStart >= 0 && housingStart > categoryStart && transportationStart > housingStart && rowsEnd > transportationStart);
  const labels = rows => [...rows.matchAll(/label: '([^']+)'/g)].map(match => match[1]);
  const categories = budget.slice(categoryStart, housingStart);
  const housing = budget.slice(housingStart, transportationStart);
  const transportation = budget.slice(transportationStart, rowsEnd);

  assert.deepEqual(labels(categories), ['Housing', 'Transportation', 'Utilities', 'Subscription', 'Insurance', 'Other', 'Income', 'Savings Goal']);
  assert.match(categories, /label: 'Savings Goal'.*kind: 'goal'.*available: Boolean\(showBudgetGoals\)/);
  assert.match(budget, /case 'goal':\s*setBudgetAddPage\(null\);\s*return setGoalAddRequest/);
  assert.deepEqual(labels(housing), ['Mortgage Loan', 'HOA', 'Rent']);
  assert.deepEqual(labels(transportation), ['Auto Loan', 'Gas / EV charging', 'Maintenance & repairs', 'Registration']);
  assert.match(budget, /onAdd=\{canEdit && budgetSection === 'Budget'[^\n]+setBudgetAddPage\('categories'\)/);
  assert.match(budget, /visible=\{budgetAddPage !== null && !showAddBillModal[^\n]*\}\s*onClose=\{dismissBudgetAddFlow\}/);
  assert.match(budget, /title="Add Budget"/);
  assert.match(budget, /accessibilityLabel="Back to Add Budget"\s*onPress=\{closeBudgetAddPage\}/);
  assert.match(categories, /label: 'Other'[^\n]+kind: 'bill', category: 'other_bill', preset: 'custom'/);

  assert.match(housing, /label: 'Mortgage Loan'[^\n]+accountType: 'Mortgage'[^\n]+available: canAddDebtAccount/);
  assert.match(housing, /label: 'HOA'[^\n]+category: 'housing', preset: 'hoa'/);
  assert.match(housing, /label: 'Rent'[^\n]+category: 'housing', preset: 'rent'/);
  assert.match(transportation, /label: 'Auto Loan'[^\n]+accountType: 'Auto loan'[^\n]+available: canAddDebtAccount/);
  assert.match(transportation, /label: 'Gas \/ EV charging'[^\n]+kind: 'limit', key: 'custom:gas \/ ev charging'/);
  assert.match(transportation, /label: 'Maintenance & repairs'[^\n]+kind: 'limit', key: 'custom:maintenance & repairs'/);
  assert.match(transportation, /label: 'Registration'[^\n]+kind: 'bill', category: 'other_bill', preset: 'registration'/);
  assert.match(budget, /if \(onStartNewAccount\?\.\(\) === false\) return;\s*setNewAccountType\(accountType\);/);
  assert.match(budget, /initialAccountType=\{newAccountType\}\s*lockAccountType/);
  assert.match(account, /lockAccountType = false/);
  assert.match(budget, /nameTrimmed = isCustomBudget \? customCategory : newBillName\.trim\(\)/);
  assert.match(budget, /accessibilityLabel="Add savings goal"\s*onPress=\{\(\) => setGoalAddRequest\(\{ category: 'emergency_fund' \}\)\}/);
});

test('recurring bill cadence is guarded and spending, savings, and loans have no cadence selector', () => {
  const budget = readSrc('src/screens/BudgetScreen.tsx');
  const billStart = budget.indexOf('title={editedBillCategory ?');
  const billEnd = budget.indexOf('</SheetModal>', billStart);
  const capStart = budget.indexOf('visible={capKey !== null}');
  const capEnd = budget.indexOf('</SheetModal>', capStart);
  assert.ok(billStart >= 0 && billEnd > billStart && capStart >= 0 && capEnd > capStart);
  const bill = budget.slice(billStart, billEnd);
  const cap = budget.slice(capStart, capEnd);
  assert.match(bill, /\{onSaveIrregularBillSchedules \? \([\s\S]*?>Frequency<[^]*?SUPPORTED_BILL_FREQUENCIES\.map/);
  assert.match(bill, /accessibilityLabel="Show frequency options"\s*value=\{showBillFrequencyOptions\}\s*onValueChange=\{setShowBillFrequencyOptions\}/);
  assert.match(bill, /\{showBillFrequencyOptions \? <View[^]*?SUPPORTED_BILL_FREQUENCIES\.map/);
  assert.match(budget, /setShowBillFrequencyOptions\(false\);\s*setBillFrequency\(preset === 'registration' \? 'annual' : 'monthly'\)/);
  assert.match(budget, /const savedFrequency = savedSchedule\?\.frequency \?\? 'monthly';\s*setBudgetBillPreset\(undefined\);\s*setShowBillFrequencyOptions\(savedFrequency !== 'monthly'\);\s*setBillFrequency\(savedFrequency\)/);
  assert.match(bill, /Registration due date \*/);
  assert.match(bill, /!isSupportedBillFrequency\(billFrequency\)/);
  for (const editor of [cap, readSrc('src/components/SavingsGoalsSection.tsx'), readSrc('src/components/UnifiedAccountEditorModal.tsx')]) {
    assert.doesNotMatch(editor, />Frequency<|SUPPORTED_BILL_FREQUENCIES/);
  }
  assert.match(bill, /placeholder=\{newBillCopy\?\.nameExample/);
  assert.match(cap, /`\$\{selectedLimitCategory.label\} monthly limit`/);
  assert.match(cap, /placeholder=\{selectedLimitCategory\?\.amountExample \?\? '0.00'\}/);
  assert.match(budget, /key: 'custom:groceries', label: 'Groceries', amountExample: 'e\.g\. 500\.00'/);
  assert.match(budget, /key: 'custom:shopping', label: 'Shopping', amountExample: 'e\.g\. 200\.00'/);
  for (const example of ['Electric bill', 'Streaming subscription', 'Car insurance']) {
    assert.ok(budget.includes(`nameExample: 'e.g. ${example}'`));
  }
});

test('Budget + closes parent sheets only on successful saves and opens the saved item group', () => {
  const budget = readSrc('src/screens/BudgetScreen.tsx');
  const account = readSrc('src/components/UnifiedAccountEditorModal.tsx');
  assert.match(budget, /const completeBudgetAdd = \(categoryKey\?: string\) => \{\s*if \(budgetAddPage === null\) return;\s*setBudgetAddPage\(null\);\s*setBudgetSection\('Budget'\);\s*if \(categoryKey\) \{\s*setSpendingMonth\(null\);\s*setExpandedCategory\(categoryKey\);/);
  assert.match(budget, /const saved = await onSaveNewDebt\(draft\);\s*if \(!saved\) return false;\s*completeBudgetAdd\(unifiedLoanBudgetCategory\(draft.category\) \?\? undefined\);/);
  assert.match(budget, /const dismissBudgetAddFlow = \(\) => \{\s*setNewAccountType\(null\);\s*setBudgetAddPage\(null\);\s*\};/);
  assert.match(budget, /onClose=\{dismissBudgetAddFlow\}\s*onSaveNewDebt=\{saveBudgetAccount\}/);
  assert.match(budget, /visible=\{budgetAddPage !== null[^\n]+\}\s*onClose=\{dismissBudgetAddFlow\}[\s\S]*?closeLabel="Close Add Budget"/);
  assert.match(budget, /accessibilityLabel="Close Add Budget"\s*onPress=\{dismissBudgetAddFlow\}/);
  assert.match(budget, /const closeBillModal = \(\) => \{\s*if \(billSaveBusyRef\.current\) return;\s*if \(budgetAddPage !== null\) setBudgetAddPage\(null\);/);
  assert.match(budget, /const closeIncomeEditor = \(\) => \{[\s\S]*?if \(budgetAddPage !== null\) setBudgetAddPage\(null\);/);
  assert.match(budget, /const closeSpendingLimit = \(\) => \{[\s\S]*?if \(budgetAddPage !== null\) setBudgetAddPage\(null\);/);
  assert.match(account, /const ok = await onSaveNewDebt\(draft\);\s*if \(ok\) \{\s*onClose\(\);/);
  assert.match(budget, /if \(!billWriteConfirmed && budgetAddPage !== null\) \{\s*setAddBillError\(pairingCleanupWarning\);\s*return;\s*\}\s*completeBudgetAdd\(resolveRecurringBillBudgetCategory\(newBill, categoryLabels\).categoryKey\);/);
  assert.match(budget, /completeBudgetAdd\(\);\s*setCapKey\(null\);\s*\} catch/);
  assert.match(budget, /completeBudgetAdd\(\);\s*draftIncomeIdRef.current = null;\s*setShowIncomeModal\(false\);\s*\} catch/);
  assert.match(budget, /incomeEditorId === 'new' \? \(draftIncomeIdRef.current \?\?= Crypto.randomUUID\(\)\)/);
  assert.match(budget, /incomeEditorId === 'new' && !existingSource\s*\? \[\.\.\.data.additionalIncomes, source\]/);
});

test('HOA keeps its name and housing allocation while Auto Loan keeps one transportation payment', () => {
  const hoa = { id: 'hoa-1', name: 'Oak Ridge', category: 'housing', amount: makeMoney('USD', 8500), active: true };
  const custom = { ...hoa, id: 'other-1', name: 'Club', category: 'other_bill', amount: makeMoney('USD', 3500) };
  const settings = JSON.parse(JSON.stringify({
    ...createDefaultOnboardingData('owner-1'),
    recurringBillCategoryLabelByBillId: { [hoa.id]: 'HOA', [custom.id]: 'Neighborhood club' },
  }));
  validateStoredAmounts(settings);
  const labels = settings.recurringBillCategoryLabelByBillId;
  const subtype = getHousingBillBudgetSubtype(hoa, labels[hoa.id]);
  assert.equal(`Edit ${subtype} Budget`, 'Edit HOA Budget');
  assert.equal(formatBudgetSubtypeLabel(subtype, hoa.name), 'HOA · Oak Ridge');
  assert.equal(formatBudgetSubtypeLabel(getHousingBillBudgetSubtype({ ...hoa, name: 'HOA · Oak Ridge' }), 'HOA · Oak Ridge'), 'HOA · Oak Ridge');
  assert.equal(getHousingBillBudgetSubtype({ ...custom, name: 'HOA Club' }, 'HOA'), undefined);
  assert.equal(resolveRecurringBillBudgetCategory(hoa, labels).categoryKey, 'housing');
  assert.equal(resolveRecurringBillBudgetCategory(custom, labels).categoryKey, 'custom:neighborhood club');
  const rows = calculateCategoryBreakdown({
    recurringBills: [hoa, custom], customCategoryLabelsByBillId: labels,
    unifiedLoans: [{ id: 'auto-1', category: 'Auto loan', balance: 12000, minimumPayment: 410 }],
    monthlyIncome: 2500, monthlyDebtPlanPayment: 0, currencyCode: 'USD',
  });
  assert.deepEqual(rows.filter(row => row.count > 0 && row.amount > 0).map(row => [row.categoryKey, row.amount, row.count]), [
    ['housing', 85, 1], ['custom:neighborhood club', 35, 1], ['custom:transportation', 410, 1],
  ]);
  assert.equal(formatBudgetSubtypeLabel('Auto Loan', 'Civic'), 'Auto Loan · Civic');
});

test('ordinals format all key day-of-month edge cases and monthly summaries', () => {
  const expected = {
    1: '1st',
    2: '2nd',
    3: '3rd',
    4: '4th',
    5: '5th',
    11: '11th',
    12: '12th',
    13: '13th',
    21: '21st',
    22: '22nd',
    23: '23rd',
    31: '31st',
  };
  for (const [day, label] of Object.entries(expected)) {
    assert.equal(formatDayOrdinal(Number(day)), label);
  }
  assert.equal(formatDueDayOfMonth(1), '1st of each month');
  assert.equal(formatDueDayOfMonth(5), '5th of each month');
  assert.equal(formatDueDayOfMonth(null), 'Not set');
  assert.equal(formatDueDateSummary(5), 'Due: 5th of each month');
  assert.equal(formatDueDateSummary(null), 'Due date not set');
});

test('Cards and Other debt separate cleanly without double counting minimums or Planned Extra', () => {
  const debts = [
    { id: 'c1', name: 'Sapphire', category: 'Credit card', balance: 2500, minimumPayment: 75, dueDay: 5 },
    { id: 'p1', name: 'Personal Loan', category: 'Personal loan', balance: 4000, minimumPayment: 160, dueDay: 12 },
    { id: 'm1', name: 'Home Mortgage', category: 'Mortgage', balance: 280000, minimumPayment: 2100, dueDay: 1 },
    { id: 'a1', name: 'Civic Auto', category: 'Auto loan', balance: 14000, minimumPayment: 380, dueDay: 18 },
  ];

  const plan = selectDebtPlanBreakdown(debts, 200, 'USD');
  assert.equal(plan.cards.length, 1);
  assert.equal(plan.otherDebts.length, 1);
  assert.equal(plan.cardsExtra, 200);
  assert.equal(plan.otherDebtsExtra, 0);
  assert.equal(plan.cardsTotal, 275);
  assert.equal(plan.otherDebtsTotal, 160);
  assert.equal(plan.total, 435);
  assert.equal(plan.cardsTotal + plan.otherDebtsTotal, plan.total);

  const breakdown = calculateCategoryBreakdown({
    recurringBills: [],
    unifiedLoans: debts.filter(d => d.category === 'Mortgage' || d.category === 'Auto loan'),
    monthlyIncome: 6000,
    monthlyDebtPlanPayment: plan.cardsTotal,
    debtAccountCount: plan.cards.length,
    otherDebtPlanPayment: plan.otherDebtsTotal,
    otherDebtAccountCount: plan.otherDebts.length,
    currencyCode: 'USD',
  });
  const visible = buildMonthlyBudgetBreakdown({
    categories: breakdown,
    hasActiveDebt: plan.accounts.length > 0,
    hasActiveCards: plan.cards.length > 0 || plan.cardsExtra > 0,
    hasOtherDebt: plan.otherDebts.length > 0 || plan.otherDebtsExtra > 0,
    monthlyIncome: 6000,
  });

  const cardsRow = visible.find(row => row.categoryKey === 'debt');
  const otherDebtRow = visible.find(row => row.categoryKey === 'other_debt');
  const homeRow = visible.find(row => row.categoryKey === 'housing');
  const autoRow = visible.find(row => row.categoryKey === 'custom:transportation');
  assert.equal(cardsRow?.label, 'Cards');
  assert.equal(cardsRow?.amount, 275);
  assert.equal(otherDebtRow?.label, 'Other debt');
  assert.equal(otherDebtRow?.amount, 160);
  assert.equal(homeRow?.amount, 2100);
  assert.equal(autoRow?.amount, 380);

  const cashflow = calculateMonthlyCashflow({
    monthlyIncome: 6000,
    recurringBills: [],
    monthlyDebtPlanPayment: plan.total,
    unifiedLoans: debts.filter(d => d.category === 'Mortgage' || d.category === 'Auto loan'),
    currencyCode: 'USD',
  });
  assert.equal(cashflow.totalCommitments, 275 + 160 + 2100 + 380);

  // When only Other debt exists (no credit cards), Planned Extra applies once to Other debt.
  const onlyOther = selectDebtPlanBreakdown([debts[1]], 150, 'USD');
  assert.equal(onlyOther.cards.length, 0);
  assert.equal(onlyOther.cardsExtra, 0);
  assert.equal(onlyOther.otherDebtsExtra, 150);
  assert.equal(onlyOther.otherDebtsTotal, 310);
  assert.equal(onlyOther.total, 310);
});

test('Expense classifies Card payments separately from Other debt payments without double counting', () => {
  const debts = [
    { id: 'c1', name: 'Sapphire', category: 'Credit card', balance: 2500, minimumPayment: 75, dueDay: 5 },
    { id: 'p1', name: 'Personal Loan', category: 'Personal loan', balance: 4000, minimumPayment: 160, dueDay: 12 },
  ];
  const transactions = [
    {
      id: 'tx-card',
      accountId: 'c1',
      category: 'payment',
      amount: moneyFromMajor(150, 'USD'),
      date: '2026-05-05',
      payee: 'Sapphire',
      memo: '',
      source: 'manual',
      isPending: false,
      deletedAt: null,
      createdAt: '2026-05-05T12:00:00Z',
    },
    {
      id: 'tx-other',
      accountId: 'p1',
      category: 'payment',
      amount: moneyFromMajor(160, 'USD'),
      date: '2026-05-12',
      payee: 'Personal Loan',
      memo: '',
      source: 'manual',
      isPending: false,
      deletedAt: null,
      createdAt: '2026-05-12T12:00:00Z',
    },
  ];
  const summary = summarizeMonthlyExpenses({
    month: '2026-05',
    currencyCode: 'USD',
    transactions,
    debts,
  });
  const cards = summary.categories.find(c => c.categoryKey === 'debt');
  const other = summary.categories.find(c => c.categoryKey === 'other_debt');
  assert.equal(cards?.label, 'Cards');
  assert.equal(cards?.amount, 150);
  assert.equal(other?.label, 'Other debt');
  assert.equal(other?.amount, 160);
  assert.equal(summary.totalDebtPayments, 310);
});

test('Recurring bill cadences expose exact 4 options, compute reserves cleanly, preserve unsupported cadences, and Forecast uses actual due dates', () => {
  assert.deepEqual(
    SUPPORTED_BILL_FREQUENCIES.map(item => item.label),
    ['Monthly', '3 mo', '6 mo', 'Yearly'],
  );

  assert.equal(moneyToMajor(calculateBillMonthlyReserve(moneyFromMajor(120, 'USD'), 'annual')), 10);
  assert.equal(moneyToMajor(calculateBillMonthlyReserve(moneyFromMajor(180, 'USD'), 'semiannual')), 30);
  assert.equal(moneyToMajor(calculateBillMonthlyReserve(moneyFromMajor(90, 'USD'), 'quarterly')), 30);
  assert.equal(moneyToMajor(calculateBillMonthlyReserve(moneyFromMajor(50, 'USD'), 'monthly')), 50);

  // Unsupported saved cadence is preserved without throwing (including through storage validation).
  assert.equal(isSupportedBillFrequency('biweekly'), false);
  assert.equal(formatBillFrequencyLabel('biweekly'), 'Biweekly');
  assert.equal(moneyToMajor(calculateBillMonthlyReserve(moneyFromMajor(45, 'USD'), 'biweekly')), 97.5);
  assert.equal(moneyToMajor(calculateBillMonthlyReserveSafe(moneyFromMajor(45, 'USD'), 'biweekly')), 97.5);
  assert.equal(moneyToMajor(calculateBillMonthlyReserveSafe(moneyFromMajor(45, 'USD'), 'every_10_days')), 45);
  assert.equal(moneyToMajor(calculateBillMonthlyReserveSafe(moneyFromMajor(45, 'USD'), null)), 45);
  assert.throws(() => calculateBillMonthlyReserve(moneyFromMajor(45, 'USD'), 'every_10_days'), /Invalid bill frequency/);
  const savedProfile = createDefaultOnboardingData('test-user');
  savedProfile.irregularBillScheduleByBillId = { 'bill-legacy': { frequency: 'biweekly' } };
  assert.doesNotThrow(() => validateStoredAmounts(savedProfile));

  // Forecast shows the actual $120 yearly due on June 15, NOT repeated $10 monthly outflows.
  const yearlyBill = {
    id: 'bill-yearly',
    name: 'Car Registration',
    category: 'insurance',
    amount: makeMoney('USD', 12000),
    dueDay: 15,
    paymentMethod: 'debit',
    autoPost: false,
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
  };
  const forecast = buildForecastPaydayWindows({
    todayDate: '2026-05-01',
    horizonDays: 60,
    primaryIncomeAmount: 2500,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-05-08',
    additionalIncomes: [],
    recurringBills: [yearlyBill],
    debts: [],
    transactions: [],
    currencyCode: 'USD',
    irregularBillScheduleByBillId: {
      'bill-yearly': { frequency: 'annual', nextDueDate: '2026-06-15' },
    },
  });
  const allForecastBills = forecast.windows.flatMap(w => w.bills);
  assert.equal(allForecastBills.length, 1);
  assert.equal(allForecastBills[0].date, '2026-06-15');
  assert.equal(allForecastBills[0].amount, 120);
});

test('monthly amount-only edits skip an unchanged irregular schedule write', () => {
  const monthlyOnly = { other: { frequency: 'annual' } };
  const monthlyResult = nextIrregularBillSchedules(monthlyOnly, 'hoa', 'monthly');
  assert.equal(monthlyResult.changed, false);
  assert.deepEqual(monthlyResult.schedules, monthlyOnly);

  const schedules = { hoa: { frequency: 'quarterly', nextDueDate: '2026-12-15' }, other: { frequency: 'annual' } };
  const result = nextIrregularBillSchedules(schedules, 'hoa', 'quarterly', '2026-12-15');
  assert.equal(result.changed, false);
  assert.deepEqual(result.schedules, schedules);
});

test('irregular schedule frequency and date edits preserve other bills', () => {
  const otherSchedule = { frequency: 'annual', nextDueDate: '2027-03-01' };
  const previous = { hoa: { frequency: 'monthly' }, other: otherSchedule };
  const quarterly = nextIrregularBillSchedules(previous, 'hoa', 'quarterly', '2026-12-15');
  assert.equal(quarterly.changed, true);
  assert.deepEqual(quarterly.schedules.hoa, { frequency: 'quarterly', nextDueDate: '2026-12-15' });
  assert.equal(quarterly.schedules.other, otherSchedule);

  const unchanged = nextIrregularBillSchedules(quarterly.schedules, 'hoa', 'quarterly', '2026-12-15');
  assert.equal(unchanged.changed, false);

  const monthly = nextIrregularBillSchedules(quarterly.schedules, 'hoa', 'monthly');
  assert.equal(monthly.changed, true);
  assert.equal(Object.hasOwn(monthly.schedules, 'hoa'), false);
  assert.equal(monthly.schedules.other, otherSchedule);
});

test('schedule saves advance the shared settings ref before a following settings patch', () => {
  const budgetSrc = readSrc('src/screens/BudgetScreen.tsx');
  const homeSrc = readSrc('src/screens/HomeScreen.tsx');
  assert.match(budgetSrc, /const result = nextIrregularBillSchedules\([\s\S]*?if \(result\.changed\) await onSaveIrregularBillSchedules\(result\.schedules\);/);

  const saveHandler = homeSrc.match(/const handleSaveObligationSchedule = useCallback\(async[\s\S]*?\n  \}, \[requireConfirmedSettings, session, onUpdateOnboardingData, markSettingsUncertain\]\);/);
  assert.ok(saveHandler, 'HomeScreen owns the schedule save callback');
  assert.match(saveHandler[0], /current: latestOnboardingRef\.current/);
  assert.match(saveHandler[0], /latestOnboardingRef\.current = saved;\s*onUpdateOnboardingData\(saved\)/);
  assert.match(homeSrc, /onSaveObligationSchedule=\{handleSaveObligationSchedule\}/);
});

test('UI contracts: Home/Auto read-only sheets, Due date labels, Budget spending limits, Planned income, and Accounts cleanup', () => {
  const budgetSrc = readSrc('src/screens/BudgetScreen.tsx');
  const debtSrc = readSrc('src/screens/DebtScreen.tsx');
  const pickerSrc = readSrc('src/components/DatePickerModal.tsx');

  // 1. Home & Auto read-only sheets + Edit Details -> Accounts -> loan -> Detail
  assert.match(budgetSrc, /Edit Mortgage Loan Budget/);
  assert.match(budgetSrc, /Edit Auto Loan Budget/);
  assert.match(budgetSrc, /item.categoryKey === 'custom:transportation' \? 'Transportation'/);
  assert.match(budgetSrc, /Mort\. Payment/);
  assert.match(budgetSrc, /Monthly payment/);
  assert.match(budgetSrc, /Edit Details →/);
  assert.doesNotMatch(budgetSrc, /LOAN_CATEGORIES/);

  // 2. Due date language & ordinals
  assert.match(pickerSrc, /Select due date/);
  assert.match(pickerSrc, /formatDayOrdinal/);
  assert.match(budgetSrc, /Due date \*/);

  // 3. Spending limits and the payoff plan stay in Budget.
  assert.match(budgetSrc, /id: 'spending-limits'/);
  assert.match(budgetSrc, /Edit payoff plan →/);
  assert.match(budgetSrc, /Not included in plan/);

  // 4. Planned income + Estimated tag
  assert.match(budgetSrc, /Planned income/);
  assert.match(budgetSrc, /Estimated/);

  // 5. Accounts linked-bill cleanup
  assert.doesNotMatch(debtSrc, /Synced automatically between Accounts and Budget/);
  assert.doesNotMatch(debtSrc, /Legacy linked bill:/);
  assert.match(debtSrc, /raw\?\.startsWith\('detail:'\)/);
});
