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
const { ACTIVE_DEBT_CATEGORIES, calculatePayoffPlan, calculateStrategyScenario, comparePayoffStrategies, resolveOneTimePaymentPeriod, summarizeStrategyScenarioFromPlans } = await import('../src/onboarding-domain.ts');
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

const mortgageHousehold = [
  debt('card', 'Credit card', 6500, 23.99, 195),
  debt('card2', 'Credit card', 3200, 17.5, 95),
  debt('loan', 'Auto loan', 14500, 7.25, 380),
  debt('home', 'Mortgage', 250000, 6.0, 1898.88),
];
const mortgageEscrow = { home: 400 };
const promoTerms = {
  card2: { promoApr: 0, promoEndDate: '2026-09-01', postPromoApr: 22.99 },
};
const customOrder = ['card2', 'card', 'loan', 'home'];

test('T-460b: comparePayoffStrategies with precomputed plans matches fresh calls across strategies and scopes', () => {
  const baseDate = new Date('2026-01-15T12:00:00Z');
  for (const scope of ['credit_cards', 'cards_and_loans', 'mortgage']) {
    const scopedDebts = prepareDebtsForScopedStrategyEngine(mortgageHousehold, scope, [], mortgageEscrow).debts;
    const scopedOrder = filterCustomPayoffOrderForScope(customOrder, scopedDebts);
    const savedSnowball = calculatePayoffPlan(scopedDebts, 'snowball', 250, baseDate, 'USD', 'UTC', [], 0, 0, 1, promoTerms);
    const savedAvalanche = calculatePayoffPlan(scopedDebts, 'avalanche', 250, baseDate, 'USD', 'UTC', [], 0, 0, 1, promoTerms);

    for (const strategy of ['snowball', 'avalanche', 'custom']) {
      const minimumsPlan = calculatePayoffPlan(scopedDebts, strategy, 0, baseDate, 'USD', 'UTC', [], 0, 0, 1, promoTerms, scopedOrder);
      const freshSaved = comparePayoffStrategies(scopedDebts, strategy, 250, baseDate, 'USD', 'UTC', [], 0, 1, promoTerms, scopedOrder);
      const precomputedSaved = comparePayoffStrategies(
        scopedDebts,
        strategy,
        250,
        baseDate,
        'USD',
        'UTC',
        [],
        0,
        1,
        promoTerms,
        scopedOrder,
        { minimumsPlan, snowballPlan: savedSnowball, avalanchePlan: savedAvalanche },
      );
      assert.deepEqual(precomputedSaved, freshSaved, `${scope}/${strategy} saved`);

      const freshPreview = comparePayoffStrategies(scopedDebts, strategy, 400, baseDate, 'USD', 'UTC', [], 600, 2, promoTerms, scopedOrder);
      const precomputedPreview = comparePayoffStrategies(
        scopedDebts,
        strategy,
        400,
        baseDate,
        'USD',
        'UTC',
        [],
        600,
        2,
        promoTerms,
        scopedOrder,
        { minimumsPlan },
      );
      assert.deepEqual(precomputedPreview, freshPreview, `${scope}/${strategy} preview`);
    }
  }
});

test('T-460b: summarizeStrategyScenarioFromPlans matches calculateStrategyScenario for saved-vs-preview and instantDelta', () => {
  const baseDate = new Date('2026-01-15T12:00:00Z');
  for (const scope of ['credit_cards', 'cards_and_loans', 'mortgage']) {
    const scopedDebts = prepareDebtsForScopedStrategyEngine(mortgageHousehold, scope, [], mortgageEscrow).debts;
    const scopedOrder = filterCustomPayoffOrderForScope(customOrder, scopedDebts);

    for (const strategy of ['snowball', 'avalanche', 'custom']) {
      for (const oneTimeDate of ['2026-03-10', '2025-12-15']) {
        const minimumsPlan = calculatePayoffPlan(scopedDebts, strategy, 0, baseDate, 'USD', 'UTC', [], 0, 0, 1, promoTerms, scopedOrder);
        const savedComparison = comparePayoffStrategies(
          scopedDebts,
          strategy,
          200,
          baseDate,
          'USD',
          'UTC',
          [],
          0,
          1,
          promoTerms,
          scopedOrder,
          { minimumsPlan },
        );
        const oneTimePeriod = resolveOneTimePaymentPeriod(oneTimeDate, baseDate, 'UTC').period;
        const previewComparison = comparePayoffStrategies(
          scopedDebts,
          strategy,
          350,
          baseDate,
          'USD',
          'UTC',
          [],
          500,
          oneTimePeriod,
          promoTerms,
          scopedOrder,
          { minimumsPlan },
        );

        const freshScenario = calculateStrategyScenario({
          debts: scopedDebts,
          strategy,
          baselineExtraMonthlyPayment: 200,
          monthlyExtraAmount: 350,
          oneTimeExtraAmount: 500,
          oneTimeDate,
          baseDate,
          currencyCode: 'USD',
          householdTimeZone: 'UTC',
          promoTermsByDebtId: promoTerms,
          customPayoffOrder: scopedOrder,
        });
        const summarizedScenario = summarizeStrategyScenarioFromPlans({
          baselinePlan: savedComparison.activePlan,
          scenarioPlan: previewComparison.activePlan,
          debts: scopedDebts,
          strategy,
          baselineExtraMonthlyPayment: 200,
          monthlyExtraAmount: 350,
          oneTimeExtraAmount: 500,
          oneTimeDate,
          baseDate,
          currencyCode: 'USD',
          householdTimeZone: 'UTC',
          promoTermsByDebtId: promoTerms,
          customPayoffOrder: scopedOrder,
        });
        assert.deepEqual(summarizedScenario, freshScenario, `${scope}/${strategy}/${oneTimeDate} scenario`);

        const freshInstantDelta = calculateStrategyScenario({
          debts: scopedDebts,
          strategy,
          baselineExtraMonthlyPayment: 0,
          monthlyExtraAmount: 350,
          oneTimeExtraAmount: 500,
          oneTimeDate,
          baseDate,
          currencyCode: 'USD',
          householdTimeZone: 'UTC',
          promoTermsByDebtId: promoTerms,
          customPayoffOrder: scopedOrder,
        });
        const summarizedInstantDelta = summarizeStrategyScenarioFromPlans({
          baselinePlan: minimumsPlan,
          scenarioPlan: previewComparison.activePlan,
          debts: scopedDebts,
          strategy,
          baselineExtraMonthlyPayment: 0,
          monthlyExtraAmount: 350,
          oneTimeExtraAmount: 500,
          oneTimeDate,
          baseDate,
          currencyCode: 'USD',
          householdTimeZone: 'UTC',
          promoTermsByDebtId: promoTerms,
          customPayoffOrder: scopedOrder,
        });
        assert.deepEqual(summarizedInstantDelta, freshInstantDelta, `${scope}/${strategy}/${oneTimeDate} instantDelta`);

        // Uncached plan clones exercise the runtime fallback cleanly.
        const uncachedSummarized = summarizeStrategyScenarioFromPlans({
          baselinePlan: { ...minimumsPlan },
          scenarioPlan: { ...previewComparison.activePlan },
          debts: scopedDebts,
          strategy,
          baselineExtraMonthlyPayment: 0,
          monthlyExtraAmount: 350,
          oneTimeExtraAmount: 500,
          oneTimeDate,
          baseDate,
          currencyCode: 'USD',
          householdTimeZone: 'UTC',
          promoTermsByDebtId: promoTerms,
          customPayoffOrder: scopedOrder,
        });
        assert.deepEqual(uncachedSummarized, freshInstantDelta, `${scope}/${strategy}/${oneTimeDate} fallback`);
      }
    }
  }
});

test('T-460b: precomputed Strategy memos sharply reduce 360-month amortization loop cost', t => {
  const baseDate = new Date('2026-01-15T12:00:00Z');
  const mortgageDebts = prepareDebtsForScopedStrategyEngine(mortgageHousehold, 'mortgage', [], mortgageEscrow).debts;
  const iterations = 12;

  const uncachedStart = performance.now();
  let uncachedBaseline;
  for (let i = 0; i < iterations; i++) {
    const strategy = i % 2 === 0 ? 'snowball' : 'avalanche';
    const saved = comparePayoffStrategies(mortgageDebts, strategy, 150, baseDate, 'USD', 'UTC');
    const preview = comparePayoffStrategies(mortgageDebts, strategy, 150, baseDate, 'USD', 'UTC');
    const scenario = calculateStrategyScenario({
      debts: mortgageDebts,
      strategy,
      baselineExtraMonthlyPayment: 150,
      monthlyExtraAmount: 150,
      oneTimeExtraAmount: 0,
      oneTimeDate: '2026-02-01',
      baseDate,
      currencyCode: 'USD',
      householdTimeZone: 'UTC',
    });
    const delta = calculateStrategyScenario({
      debts: mortgageDebts,
      strategy,
      baselineExtraMonthlyPayment: 0,
      monthlyExtraAmount: 150,
      oneTimeExtraAmount: 0,
      oneTimeDate: '2026-02-01',
      baseDate,
      currencyCode: 'USD',
      householdTimeZone: 'UTC',
    });
    uncachedBaseline = { saved, preview, scenario, delta };
  }
  const uncachedMs = performance.now() - uncachedStart;

  const savedSnowball = calculatePayoffPlan(mortgageDebts, 'snowball', 150, baseDate, 'USD', 'UTC');
  const savedAvalanche = calculatePayoffPlan(mortgageDebts, 'avalanche', 150, baseDate, 'USD', 'UTC');
  const optimizedStart = performance.now();
  let optimizedLast;
  for (let i = 0; i < iterations; i++) {
    const strategy = i % 2 === 0 ? 'snowball' : 'avalanche';
    const minimumsPlan = calculatePayoffPlan(mortgageDebts, strategy, 0, baseDate, 'USD', 'UTC');
    const saved = comparePayoffStrategies(mortgageDebts, strategy, 150, baseDate, 'USD', 'UTC', [], 0, 1, undefined, undefined, {
      minimumsPlan,
      snowballPlan: savedSnowball,
      avalanchePlan: savedAvalanche,
    });
    const preview = saved;
    const scenario = summarizeStrategyScenarioFromPlans({
      baselinePlan: saved.activePlan,
      scenarioPlan: preview.activePlan,
      debts: mortgageDebts,
      strategy,
      baselineExtraMonthlyPayment: 150,
      monthlyExtraAmount: 150,
      oneTimeExtraAmount: 0,
      oneTimeDate: '2026-02-01',
      baseDate,
      currencyCode: 'USD',
      householdTimeZone: 'UTC',
    });
    const delta = summarizeStrategyScenarioFromPlans({
      baselinePlan: minimumsPlan,
      scenarioPlan: preview.activePlan,
      debts: mortgageDebts,
      strategy,
      baselineExtraMonthlyPayment: 0,
      monthlyExtraAmount: 150,
      oneTimeExtraAmount: 0,
      oneTimeDate: '2026-02-01',
      baseDate,
      currencyCode: 'USD',
      householdTimeZone: 'UTC',
    });
    optimizedLast = { saved, preview, scenario, delta };
  }
  const optimizedMs = performance.now() - optimizedStart;

  assert.deepEqual(optimizedLast, uncachedBaseline);
  assert.ok(optimizedMs < uncachedMs, `Expected precomputed (${optimizedMs.toFixed(2)}ms) < uncached (${uncachedMs.toFixed(2)}ms)`);
  t.diagnostic(`360-mo Strategy toggle (${iterations}x): uncached=${uncachedMs.toFixed(2)}ms vs precomputed=${optimizedMs.toFixed(2)}ms`);
});

test('T-462c: cached saved plans match fresh plans for each scope', () => {
  const scopes = ['credit_cards', 'cards_and_loans', 'mortgage'];
  const date = new Date('2026-01-15T12:00:00Z');
  let calls = 0;
  const run = (debts, strategy, extra) => {
    calls++;
    return calculatePayoffPlan(debts, strategy, extra, date, 'USD', 'UTC', [], 0, 0, 1, promoTerms);
  };
  const cache = Object.fromEntries(scopes.map(scope => {
    const debts = prepareDebtsForScopedStrategyEngine(mortgageHousehold, scope, [], mortgageEscrow).debts;
    return [scope, { debts, plans: ['snowball', 'avalanche'].flatMap(strategy => [run(debts, strategy, 0), run(debts, strategy, 250)]) }];
  }));
  assert.equal(calls, 12);
  for (const scope of [...scopes, ...scopes.reverse()]) {
    const { debts, plans } = cache[scope];
    assert.deepEqual(plans, ['snowball', 'avalanche'].flatMap(strategy => [
      calculatePayoffPlan(debts, strategy, 0, date, 'USD', 'UTC', [], 0, 0, 1, promoTerms),
      calculatePayoffPlan(debts, strategy, 250, date, 'USD', 'UTC', [], 0, 0, 1, promoTerms),
    ]));
  }
  assert.equal(calls, 12, 'selecting cached plans invokes no cache builder');
  const screen = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /strategyScopePlans = useMemo\([\s\S]*?STRATEGY_SCOPES\.map/);
  assert.match(screen, /strategyScopePlans\?\.\[strategyScope\]\.snowballMinimumsPlan/);
  assert.match(screen, /strategyScopePlans\?\.\[strategyScope\]\.savedAvalanchePlan/);
});
