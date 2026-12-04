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
  isSupportedBillFrequency,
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

test('Budget + goes straight to the ordered Add Budget categories and existing editors', () => {
  const budget = readSrc('src/screens/BudgetScreen.tsx');
  const account = readSrc('src/components/UnifiedAccountEditorModal.tsx');
  const goal = readSrc('src/components/SavingsGoalsSection.tsx');
  const categoryStart = budget.indexOf('const addBudgetCategories:');
  const loanStart = budget.indexOf('const loanBudgetCategories:', categoryStart);
  const otherStart = budget.indexOf('const otherBudgetCategories:', loanStart);
  const rowsEnd = budget.indexOf('const budgetAddRows', otherStart);
  assert.ok(categoryStart >= 0 && loanStart > categoryStart && otherStart > loanStart && rowsEnd > otherStart);
  const categories = budget.slice(categoryStart, loanStart);
  const loans = budget.slice(loanStart, otherStart);
  const other = budget.slice(otherStart, rowsEnd);
  const labels = [...categories.matchAll(/label: '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(labels, [
    'Home', 'Auto', 'Utilities', 'Subscription', 'Groceries', 'Insurance', 'Loan', 'Shopping', 'Emergency Fund', 'Other',
    'Income', 'Credit Card', 'Checking', 'Savings / HYSA', 'Cash', 'Investment / Asset',
  ]);
  assert.match(budget, /onAdd=\{canEdit && budgetSection === 'Budget'[^\n]+setBudgetAddPage\('categories'\)/);
  assert.match(budget, /visible=\{budgetAddPage !== null\}\s*onClose=\{closeBudgetAddPage\}\s*contentSized/);
  assert.match(budget, /title="Add Budget"/);
  assert.match(budget, /accessibilityLabel="Back to Add Budget"\s*onPress=\{closeBudgetAddPage\}/);
  assert.doesNotMatch(budget, /title="Add to Budget"|accessibilityLabel="Add Account"|accessibilityLabel="Add recurring bill"/);

  for (const [label, action] of [
    ['Home', "kind: 'account', accountType: 'Mortgage'"],
    ['Auto', "kind: 'account', accountType: 'Auto loan'"],
    ['Utilities', "kind: 'bill', category: 'utilities'"],
    ['Subscription', "kind: 'bill', category: 'subscription'"],
    ['Insurance', "kind: 'bill', category: 'insurance'"],
    ['Groceries', "kind: 'limit', key: 'custom:groceries'"],
    ['Shopping', "kind: 'limit', key: 'custom:shopping'"],
    ['Emergency Fund', "kind: 'goal', category: 'emergency_fund'"],
    ['Loan', "kind: 'page', page: 'loan'"],
    ['Other', "kind: 'page', page: 'other'"],
  ]) {
    const row = categories.split('\n').find(line => line.includes(`label: '${label}'`));
    assert.ok(row?.includes(`action: { ${action} }`), `${label} route`);
  }
  const loanOptions = [...loans.matchAll(/label: '([^']+)'[^\n]+accountType: '([^']+)'/g)]
    .map(([, label, accountType]) => [label, accountType]);
  assert.deepEqual(loanOptions, [
    ['Personal Loan', 'Personal loan'],
    ['Student Loan', 'Student loan'],
    ['Home Equity Loan', 'Home equity loan'],
    ['Small Business Loan', 'Small business loan'],
    ['Credit Builder Loan', 'Credit builder loan'],
    ['Other Loan', 'Other loan'],
  ]);
  assert.match(categories, /label: 'Loan'[^\n]+available: canAddDebtAccount/);
  assert.doesNotMatch(loans, /HELOC|Mortgage|Auto [Ll]oan/);
  assert.match(account, /value: 'HELOC', label: 'HELOC'[^\n]+unavailable: true/);
  assert.match(other, /kind: 'bill', category: 'other_bill'/);
  assert.match(other, /kind: 'bill', category: 'housing'/);
  assert.match(other, /kind: 'limit', key: 'other_bill'/);
  assert.match(other, /label: 'Savings Goal'[^\n]+kind: 'goal', category: 'custom'/);
  assert.match(budget, /if \(onStartNewAccount\?\.\(\) === false\) return;\s*setBudgetAddPage\(null\);\s*setNewAccountType\(accountType\);/);
  assert.match(budget, /initialAccountType=\{newAccountType\}/);
  assert.match(account, /initialAccountType \?\? resolveInitialUnifiedAccountType/);
  assert.match(budget, /setNewBillName\(''\);[\s\S]*?setNewBillCategory\(category\)/);
  assert.match(budget, /openAddGoalRequest=\{goalAddRequest\}/);
  assert.match(goal, /setDraftName\(''\);\s*setDraftCategory\(category\);/);
});

test('recurring bill cadence is guarded and spending, savings, and loans have no cadence selector', () => {
  const budget = readSrc('src/screens/BudgetScreen.tsx');
  const billStart = budget.indexOf('title={editingBill ?');
  const billEnd = budget.indexOf('</SheetModal>', billStart);
  const capStart = budget.indexOf('visible={capKey !== null}');
  const capEnd = budget.indexOf('</SheetModal>', capStart);
  assert.ok(billStart >= 0 && billEnd > billStart && capStart >= 0 && capEnd > capStart);
  const bill = budget.slice(billStart, billEnd);
  const cap = budget.slice(capStart, capEnd);
  assert.match(bill, /\{onSaveIrregularBillSchedules \? \([\s\S]*?>Frequency<[^]*?SUPPORTED_BILL_FREQUENCIES\.map/);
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
  assert.equal(moneyToMajor(calculateBillMonthlyReserveSafe(moneyFromMajor(45, 'USD'), 'biweekly')), 45);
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

test('UI contracts: Home/Auto read-only sheets, Due date labels, Budget spending limits, Planned income, and Accounts cleanup', () => {
  const budgetSrc = readSrc('src/screens/BudgetScreen.tsx');
  const debtSrc = readSrc('src/screens/DebtScreen.tsx');
  const pickerSrc = readSrc('src/components/DatePickerModal.tsx');

  // 1. Home & Auto read-only sheets + Edit Details -> Accounts -> loan -> Detail
  assert.match(budgetSrc, /Edit Home Budget/);
  assert.match(budgetSrc, /Edit Auto Budget/);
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
