import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  calculateCategoryBreakdown,
  calculateMonthlyCashflow,
  calculateSafeExtraToday,
  calculateSafeToSpendSummary,
  selectDebtPlanCommitment,
} from '../src/finance/budget.ts';
import { makeMoney } from '../src/finance/money.ts';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('safe extra reconciles four inputs in currency units and clamps deficits', () => {
  const inputs = { remainingMonthlyCashflow: 1200.25, unsettled14dObligations: 300.10, variableCapOverage: 50.05, goalContributions: 100.10, currencyCode: 'USD' };
  assert.deepEqual(calculateSafeExtraToday(inputs), { safeExtraAmount: 750, status: 'surplus' });
  assert.deepEqual(calculateSafeExtraToday({ ...inputs, remainingMonthlyCashflow: 100 }), { safeExtraAmount: 0, status: 'deficit' });
  assert.throws(() => calculateSafeExtraToday({ ...inputs, goalContributions: -1 }), RangeError);
});

test('Home preserves safe extra consumers and hands the reconciled inputs to the simulator', () => {
  const home = source('src/screens/HomeScreen.tsx');
  const cardStart = home.indexOf("id: 'payoff_strategy'");
  assert.notEqual(cardStart, -1);
  const cardEnd = home.indexOf('</Card>', cardStart);
  assert.ok(cardEnd > cardStart);
  const card = home.slice(cardStart, cardEnd);
  assert.doesNotMatch(card, /Safe Extra|Simulate extra/);
  for (const name of ['remainingMonthlyCashflow', 'unsettled14dObligations', 'variableCapOverage', 'goalContributions', 'upcoming14dItems', 'mortgageEscrowByDebtId', 'liquidCashTotal', 'paydaySafeExtraAmount', 'onOpenPaydaySimulate', 'StrategyDraftHandoff']) assert.ok(home.includes(name), name);
  assert.match(home, /safeExtra\.safeExtraAmount/);
  assert.match(home, /FiveTabShell/);
  assert.match(home, /widget/i);
});

test('Forecast safe extra action sits between summary and windows and is capability gated', () => {
  const timeline = source('src/components/ForecastTimeline.tsx');
  const summary = timeline.indexOf('Projected in minus out');
  const action = timeline.indexOf('Est. safe extra today', summary);
  const windows = timeline.indexOf('forecast.windows.map', action);
  assert.ok(summary >= 0 && action > summary && windows > action);
  assert.match(timeline, /See math & simulate →/);
  assert.match(timeline, /safeExtraAmount != null/);
  const budget = source('src/screens/BudgetScreen.tsx');
  assert.match(budget, /useCapability\('payday_confidence'\)/);
  assert.match(budget, /paydayConfidenceEnabled && onOpenPaydaySimulate \? paydaySafeExtraAmount : null/);
});

test('simulator exposes reconciling math, scoped what-if controls, metrics and handoff', () => {
  const sheet = source('src/components/PaydaySimulateSheet.tsx');
  for (const label of ['Simulate Extra Payment', 'IS CALCULATED', 'Left to allocate (monthly)', 'Unpaid due (next 14 days)', 'Budget overages', 'Savings goal targets', 'Est. safe extra today', 'Liquid cash on hand (reference)', 'Show 14d bills ▾', 'Hide 14d bills ▴', 'ONE-TIME EXTRA TO TEST', 'Safe ·', 'Exceeds est. safe extra by', 'PAYOFF DATE', 'INTEREST SAVED', 'Applied to', 'Preview in Strategy →']) assert.ok(sheet.includes(label), label);
  for (const symbol of ['CalendarDatePickerModal', 'STRATEGY_SCOPES', 'STRATEGY_SCOPE_LABELS', 'prepareDebtsForScopedStrategyEngine', 'filterCustomPayoffOrderForScope', 'strategyScope: scope', 'upcoming14dItems.map']) assert.ok(sheet.includes(symbol), symbol);
  assert.match(sheet, /value: 100\s*}/);
  assert.match(sheet, /value: 500\s*}/);
  assert.match(sheet, /value: 1000\s*}/);
  assert.match(sheet, /variableCapOverage > 0/);
  assert.match(sheet, /goalContributions > 0/);
  assert.match(sheet, /liquidCashTotal !== null/);
  assert.doesNotMatch(sheet, /Projected in minus out|Due before next payday/);
});

test('Home safeExtra reconciles to the penny with Budget Left to allocate and ignores extraMonthlyPayment', () => {
  const debts = [
    { id: 'cc-1', category: 'Credit card', balance: 1800, minimumPayment: 55.25 },
  ];
  const recurringBills = [
    { id: 'bill-1', name: 'Internet', category: 'utilities', active: true, paymentMethod: 'debit', amount: makeMoney('USD', 8050) },
  ];
  const commitmentWithZeroExtra = selectDebtPlanCommitment(debts, 0, 'USD');
  const categoryBreakdown = calculateCategoryBreakdown({
    recurringBills,
    monthlyIncome: 3000,
    monthlyDebtPlanPayment: commitmentWithZeroExtra.total,
    currencyCode: 'USD',
  });
  const cashflow = calculateMonthlyCashflow({
    monthlyIncome: 3000,
    recurringBills,
    monthlyDebtPlanPayment: commitmentWithZeroExtra.total,
    currencyCode: 'USD',
  });

  // Case 1: no caps, no goals, no single purchases -> remainingMonthlyCashflow === Budget Left to allocate
  const baseSummary = calculateSafeToSpendSummary({
    monthlyIncome: 3000,
    billsAndDebtCommitments: cashflow.totalCommitments,
    categoryCommitmentsByKey: Object.fromEntries(categoryBreakdown.map(c => [c.categoryKey, c.amount])),
    currencyCode: 'USD',
  });
  const baseSafeExtra = calculateSafeExtraToday({
    remainingMonthlyCashflow: cashflow.remainingFreeCashflow - baseSummary.incrementalCaps,
    unsettled14dObligations: 80.5,
    variableCapOverage: baseSummary.capOverage,
    goalContributions: 0,
    currencyCode: 'USD',
  });
  assert.equal(baseSummary.safeToSpend, 2864.25);
  assert.equal(baseSafeExtra.safeExtraAmount, 2783.75);

  // Case 2: with incremental caps ($200), cap overage ($35.10), goal contributions ($150), and single purchases (ignored in Budget)
  const richSummary = calculateSafeToSpendSummary({
    monthlyIncome: 3000,
    billsAndDebtCommitments: cashflow.totalCommitments,
    categoryCommitmentsByKey: Object.fromEntries(categoryBreakdown.map(c => [c.categoryKey, c.amount])),
    variableCategoryCaps: { 'custom:groceries': 200 },
    actualSpendingByKey: { 'custom:groceries': 235.1 },
    goalContributionsTotal: 150,
    currencyCode: 'USD',
  });
  const remainingMonthlyCashflow = Math.round((cashflow.remainingFreeCashflow - richSummary.incrementalCaps) * 100) / 100;
  const richSafeExtra = calculateSafeExtraToday({
    remainingMonthlyCashflow,
    unsettled14dObligations: 80.5,
    variableCapOverage: richSummary.capOverage,
    goalContributions: richSummary.goalContributions,
    currencyCode: 'USD',
  });
  assert.equal(richSummary.safeToSpend, 2479.15);
  assert.equal(richSafeExtra.safeExtraAmount, 2398.65);

  const home = source('src/screens/HomeScreen.tsx');
  assert.match(home, /calculateTotalMonthlyIncomeForMonth/);
  assert.match(home, /selectDebtPlanCommitment\(monthDebts,\s*0,\s*currencyCode\)/);
  assert.match(home, /const currentMonthBudgetSummary = useMemo/);
  assert.doesNotMatch(home, /pairedDebtMinimums|singlePurchasesTotal/);
  const summaryStart = home.indexOf('const currentMonthBudgetSummary = useMemo');
  const summaryEnd = home.indexOf('const safeExtra = useMemo', summaryStart);
  assert.ok(summaryStart > 0 && summaryEnd > summaryStart);
  const summaryBlock = home.slice(summaryStart, summaryEnd);
  assert.doesNotMatch(summaryBlock, /extraMonthlyPayment|plan\.monthlyTotalPayment/);
});
