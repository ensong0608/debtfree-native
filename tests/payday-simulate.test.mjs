import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateSafeExtraToday } from '../src/finance/budget.ts';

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
