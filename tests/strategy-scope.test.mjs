import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const resolved = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(resolved))) return next(resolved.href, context);
  }
  return next(specifier, context);
} });
const { ACTIVE_DEBT_CATEGORIES, calculateStrategyScenario } = await import('../src/onboarding-domain.ts');
const { filterActiveDebtsForStrategyScope, filterCustomPayoffOrderForScope, mergeScopedCustomPayoffOrder, prepareDebtsForScopedStrategyEngine } = await import('../src/finance/strategy-scope.ts');

const debt = (id, category, balance, apr, minimumPayment) => ({ id, name: id, category, balance, apr, minimumPayment, originalBalance: balance, dueDay: 15, creditLimit: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
const household = [debt('card', 'Credit card', 5000, 24, 150), debt('card2', 'Credit card', 2500, 18, 90), debt('loan', 'Auto loan', 12000, 8, 350), debt('home', 'Mortgage', 80000, 5, 900), debt('archived', 'Credit card', 0, 20, 0)];
const ids = debts => debts.map(item => item.id);

test('scope filters active cards and all nine non-mortgage categories', () => {
  const all = ACTIVE_DEBT_CATEGORIES.map((category, index) => debt(String(index), category, 1000, 10, 50));
  all.push(debt('mortgage', 'Mortgage', 10000, 5, 200), debt('archived', 'Credit card', 0, 20, 0));
  assert.deepEqual(ids(filterActiveDebtsForStrategyScope(all, 'credit_cards', ['archived'])), ['0']);
  assert.equal(filterActiveDebtsForStrategyScope(all, 'cards_and_loans', ['archived']).length, 9);
  assert.deepEqual(ids(filterActiveDebtsForStrategyScope(all, 'mortgage', ['archived'])), ['mortgage']);
});

test('mortgage preparation subtracts only known valid escrow', () => {
  const homes = [debt('known', 'Mortgage', 10000, 5, 500), debt('missing', 'Mortgage', 10000, 5, 500), debt('invalid', 'Mortgage', 10000, 5, 500)];
  const result = prepareDebtsForScopedStrategyEngine(homes, 'mortgage', [], { known: 125, invalid: 600 });
  assert.deepEqual(result.debts.map(item => item.minimumPayment), [375, 500, 500]);
  assert.equal(result.escrowExcludedCount, 1);
  assert.equal(result.escrowMissingCount, 2);
});

test('scoped scenarios produce distinct results and handle empty scope', () => {
  const run = scope => calculateStrategyScenario({ debts: prepareDebtsForScopedStrategyEngine(household, scope, ['archived'], { home: 200 }).debts, strategy: 'avalanche', baselineExtraMonthlyPayment: 0, monthlyExtraAmount: 200, oneTimeExtraAmount: 300, baseDate: new Date('2026-01-15T12:00:00Z'), currencyCode: 'USD', householdTimeZone: 'UTC' });
  const results = ['credit_cards', 'cards_and_loans', 'mortgage'].map(run);
  for (const field of ['debtFreeDateLabel', 'totalInterest']) assert.equal(new Set(results.map(result => result.projected[field])).size, 3, field);
  for (const field of ['monthsSaved', 'interestSaved']) assert.equal(new Set(results.map(result => result[field])).size, 3, field);
  assert.deepEqual(results.map(result => ids(result.projected.payoffOrder)), [['card', 'card2'], ['card', 'card2', 'loan'], ['home']]);
  const empty = calculateStrategyScenario({ debts: [], strategy: 'avalanche', baselineExtraMonthlyPayment: 0, monthlyExtraAmount: 200, baseDate: new Date('2026-01-15T12:00:00Z') });
  assert.deepEqual(empty.projected.payoffOrder, []);
});

test('custom card ordering preserves other scope IDs', () => {
  const order = ['card', 'loan', 'card2', 'home'];
  const cards = filterActiveDebtsForStrategyScope(household, 'credit_cards');
  assert.deepEqual(filterCustomPayoffOrderForScope(order, cards), ['card', 'card2']);
  assert.deepEqual(mergeScopedCustomPayoffOrder(order, ['card2', 'card']), ['card2', 'loan', 'card', 'home']);
});

test('screen retains scoped selector, explicit preview actions and Promo Shield', () => {
  const screen = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  const helper = readFileSync(new URL('../src/finance/strategy-scope.ts', import.meta.url), 'utf8');
  for (const label of ['Credit cards', 'Cards & loans', 'Mortgage']) assert.ok(helper.includes(label));
  for (const token of ['STRATEGY_SCOPES.map', 'Unsaved Preview', 'Discard', 'Save to Strategy', 'evaluatePromoShield', 'formatMergedPromoBadge', 'onSavePromoShieldEntry', 'mergeScopedCustomPayoffOrder']) assert.ok(screen.includes(token), token);
});
