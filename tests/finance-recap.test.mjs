import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { moneyFromMajor } from '../src/finance/money.ts';
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const path = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(path))) return next(path.href, context);
  }
  return next(specifier, context);
} });

const {
  SNAPSHOT_PAID_DOWN_SCOPE_LABELS,
  calculateMonthlyCycleExtraMinorUnits,
  calculateMonthlyNetSavedMinorUnits,
  calculateScopedSnapshotGoalPercent,
  evaluateMonthlyFollowThrough,
  getNextSnapshotPaidDownScope,
  matchesSnapshotPaidDownScope,
  resolveAvailableSnapshotPaidDownScopes,
  resolveDefaultRecapMonth,
  resolveEffectiveSnapshotPaidDownScope,
  resolveFirstTrackedMonth,
  resolveSnapshotAccountPaymentLabel,
  summarizeMonthlyDebtRecap,
  summarizeMonthlyDebtRecapTrend,
} = await import('../src/finance/recap.ts');

const debts = [
  { id: 'a', name: 'Card A', category: 'Credit card', minimumPayment: 100 },
  { id: 'b', name: 'Card B', category: 'Credit card', minimumPayment: 75 },
];

function tx(category, amount, month = '2026-11', accountId = 'a', overrides = {}) {
  return {
    id: `${category}-${month}-${accountId}-${amount}`,
    accountId,
    date: `${month}-12`,
    amount: moneyFromMajor(amount, 'USD'),
    category,
    payee: 'Fixture',
    source: 'manual',
    reconciled: false,
    createdAt: `${month}-12T12:00:00.000Z`,
    deletedAt: null,
    ...overrides,
  };
}

const summarize = (transactions, extra = {}) => summarizeMonthlyDebtRecap({
  month: '2026-11', transactions, debts, strategy: 'avalanche', currencyCode: 'USD', ...extra,
});

test('recap totals include confirmed payments and exclude pending and deleted transactions', () => {
  const recap = summarize([
    tx('payment', 150),
    tx('payment', 50, '2026-11', 'b'),
    tx('payment', 900, '2026-11', 'a', { isPending: true }),
    tx('payment', 800, '2026-11', 'a', { deletedAt: '2026-11-13T00:00:00.000Z' }),
    tx('purchase', 20),
    tx('utilities', 10),
    tx('interest', 4),
    tx('annual_fee', 2),
    tx('refund', 8, '2026-11', 'b'),
    tx('credit_adjustment', 2, '2026-11', 'b'),
    tx('payment', 100, '2026-11', null),
    tx('payment', 100, '2026-11', 'other'),
  ]);

  assert.equal(recap.totalDebtPaid, 200);
  assert.equal(recap.minimumsCovered, 150);
  assert.equal(recap.extraPaid, 50);
  assert.equal(recap.newCharges, 30);
  assert.equal(recap.interestAndFees, 6);
  assert.equal(recap.refunds, 10);
  assert.equal(recap.debtBalanceDown, 174);
  assert.equal(recap.hasActivity, true);
  assert.equal(recap.strategyLabel, 'Avalanche');
  assert.deepEqual(recap.accountBreakdowns, [
    { accountId: 'a', name: 'Card A', category: 'Credit card', paid: 150, principalPaid: 150, interestPaid: 0, escrowPaid: 0, hasUnknownSplit: false, extraPaid: 50, charges: 30, netReduction: 114 },
    { accountId: 'b', name: 'Card B', category: 'Credit card', paid: 50, principalPaid: 50, interestPaid: 0, escrowPaid: 0, hasUnknownSplit: false, extraPaid: 0, charges: 0, netReduction: 60 },
  ]);
});

test('balance up is reported when charges and fees exceed recorded payments', () => {
  const recap = summarize([tx('payment', 100), tx('purchase', 240), tx('fee', 15)]);
  assert.equal(recap.totalDebtPaid, 100);
  assert.equal(recap.debtBalanceDown, -155);
});

test('planned income is unavailable as actual take-home unless recorded take-home is supplied', () => {
  const withoutRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: undefined });
  const withRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: 2000 });
  const withInvalidRecordedTakeHome = summarize([tx('payment', 150)], { recordedTakeHome: 0 });
  assert.equal(withoutRecordedTakeHome.takeHomeIncome, null);
  assert.equal(withoutRecordedTakeHome.extraPaidSharePercent, null);
  assert.equal(withInvalidRecordedTakeHome.takeHomeIncome, null);
  assert.equal(withInvalidRecordedTakeHome.extraPaidSharePercent, null);
  assert.equal(withRecordedTakeHome.takeHomeIncome, 2000);
  assert.equal(withRecordedTakeHome.extraPaidSharePercent, 2.5);
  assert.equal(summarize([tx('payment', 100)], { recordedTakeHome: 2000 }).extraPaidSharePercent, 0);
});

test('trend spans first tracked month through current month and keeps empty tracked months', () => {
  const transactions = [
    tx('payment', 999, '2026-06', 'a', { deletedAt: '2026-06-13T00:00:00.000Z' }),
    tx('payment', 888, '2026-07', 'a', { isPending: true }),
    tx('payment', 110, '2026-08'),
    tx('payment', 777, '2026-09', 'a', { deletedAt: '2026-09-13T00:00:00.000Z' }),
    tx('payment', 130, '2026-10'),
    tx('payment', 140, '2026-12'),
    tx('payment', 555, '2027-01'),
  ];
  const trend = summarizeMonthlyDebtRecapTrend({ currentMonth: '2026-12', transactions, debts, strategy: 'custom', currencyCode: 'USD' });
  const sameRangeForAnySelectedMonth = summarizeMonthlyDebtRecapTrend({ currentMonth: '2026-12', transactions, debts, strategy: 'custom', currencyCode: 'USD' });
  assert.deepEqual(trend.map(point => point.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(trend.map(point => point.extraPaid), [10, 0, 30, 0, 40]);
  assert.deepEqual(trend.map(point => point.totalDebtPaid), [110, 0, 130, 0, 140]);
  assert.deepEqual(trend.map(point => point.shortLabel), ['Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.deepEqual(trend, sameRangeForAnySelectedMonth);
  assert.equal(trend.at(-1).month, '2026-12');
  assert.equal(trend[1].hasActivity, false);
  assert.equal(trend[3].hasActivity, false);
});

test('first tracked month is earliest confirmed linked debt activity, capped at current month', () => {
  const transactions = [
    tx('payment', 10, '2026-06'),
    tx('payment', 10, '2026-07', 'a', { isPending: true }),
    tx('payment', 10, '2026-08', 'a', { deletedAt: '2026-08-13T00:00:00.000Z' }),
    tx('payment', 10, '2026-09', 'other'),
    tx('payment', 10, '2026-10'),
    tx('payment', 10, '2026-12'),
  ];
  assert.equal(resolveFirstTrackedMonth(transactions, debts, '2026-11'), '2026-06');
  assert.equal(resolveFirstTrackedMonth(transactions, debts, '2026-05'), '2026-05');
  assert.equal(resolveFirstTrackedMonth([], debts, '2026-11'), '2026-11');
});

test('fresh Snapshot entry defaults to current month while prior tracked months remain selectable', () => {
  const transactions = [
    tx('payment', 10, '2026-08'),
    tx('payment', 10, '2026-10', 'a', { isPending: true }),
    tx('payment', 10, '2026-11', 'other'),
    tx('payment', 10, '2026-12'),
  ];
  assert.equal(resolveDefaultRecapMonth(transactions, debts, '2026-11'), '2026-11');
  assert.equal(resolveFirstTrackedMonth(transactions, debts, '2026-11'), '2026-08');
  assert.equal(resolveDefaultRecapMonth([tx('payment', 10, '2026-11')], debts, '2026-11'), '2026-11');
  assert.equal(resolveDefaultRecapMonth([], debts, '2026-11'), '2026-11');
});

test('Snapshot account payment labels use confirmed payments and scheduled commitments only', () => {
  const card = debts[0];
  const loan = { id: 'loan', name: 'Loan', category: 'Auto loan', minimumPayment: 300 };
  const row = (debt, { status = 'unpaid', required = 100, paid = 0, kind = 'debt' } = {}) => ({
    id: `${kind}:${debt.id}`, kind, dueCycleMonth: '2026-11', requiredAmount: moneyFromMajor(required, 'USD'),
    debt: kind === 'debt' ? debt : undefined,
    bill: kind === 'bill' ? { id: 'paired-bill' } : undefined,
    state: { status, confirmedMatch: { totalPaid: moneyFromMajor(paid, 'USD') } },
  });
  const label = (debt, scheduledRow, confirmedPaid = 0) => resolveSnapshotAccountPaymentLabel({
    debt, month: '2026-11', currencyCode: 'USD', currencySymbol: '$', confirmedPaid, scheduledRow,
  });

  assert.equal(label(card, row(card)), 'Min $100.00');
  assert.equal(label(loan, row(loan)), 'Due $100.00');
  assert.equal(label(loan, row(loan, { kind: 'bill' })), 'Due $100.00');
  assert.equal(label(card, row(card, { status: 'paid', required: 50, paid: 125 }), 100), 'Paid $125.00');
  assert.equal(label(loan, row(loan, { status: 'paid', required: 300, paid: 350 }), 300), 'Paid $350.00');
  const pendingRecap = summarize([tx('payment', 95, '2026-11', card.id, { isPending: true })]);
  const pendingConfirmedPaid = pendingRecap.accountBreakdowns.find(account => account.accountId === card.id)?.paid ?? 0;
  assert.equal(label(card, row(card), pendingConfirmedPaid), 'Min $100.00');
  assert.equal(label(card, undefined), null);
  assert.equal(label(card, undefined, 0), null);
  assert.equal(label(card, undefined, 45), 'Paid $45.00');
});

test('mortgage and auto loan balance changes use principal only, separate interest/escrow, and reflect balance adjustments', () => {
  const loanDebts = [
    { id: 'mort', name: 'Home Mortgage', category: 'Mortgage', minimumPayment: 1800 },
    { id: 'auto', name: 'Auto Loan', category: 'Auto loan', minimumPayment: 500 },
  ];
  const recap = summarizeMonthlyDebtRecap({
    month: '2026-11',
    debts: loanDebts,
    strategy: 'avalanche',
    currencyCode: 'USD',
    transactions: [
      tx('payment', 1800, '2026-11', 'mort', {
        principalAmount: moneyFromMajor(600, 'USD'),
        interestAmount: moneyFromMajor(900, 'USD'),
        escrowAmount: moneyFromMajor(300, 'USD'),
      }),
      tx('balance_adjustment', 50, '2026-11', 'mort'),
      tx('payment', 500, '2026-11', 'auto', {
        principalAmount: moneyFromMajor(400, 'USD'),
        interestAmount: moneyFromMajor(100, 'USD'),
      }),
      tx('payment', 125, '2026-11', 'auto', {
        id: 'auto-extra',
        principalAmount: moneyFromMajor(125, 'USD'),
      }),
    ],
  });

  assert.equal(recap.totalDebtPaid, 2425);
  assert.equal(recap.principalPaid, 1125);
  assert.equal(recap.loanInterestPaid, 1000);
  assert.equal(recap.interestAndFees, 1000);
  assert.equal(recap.escrowPaid, 300);
  assert.equal(recap.balanceAdjustments, 50);
  // Mortgage: 600 principal - 50 upward adjustment = 550; Auto: 400 + 125 = 525; Total = 1075
  assert.equal(recap.debtBalanceDown, 1075);
  assert.equal(recap.hasUnknownLoanSplit, false);
  // Credit-card minimums covered excludes mortgage/auto installments; zero cards here.
  assert.equal(recap.cardCount, 0);
  assert.equal(recap.minimumsCovered, 0);
  assert.equal(recap.accountHealth.tone, 'positive');
  assert.equal(recap.accountHealth.headline, 'You paid down $1,075.00. Keep it going!');
  const mortRow = recap.accountBreakdowns.find(r => r.accountId === 'mort');
  assert.equal(mortRow.netReduction, 550);
  assert.equal(mortRow.principalPaid, 600);
  assert.equal(mortRow.interestPaid, 900);
  assert.equal(mortRow.escrowPaid, 300);
  const autoRow = recap.accountBreakdowns.find(r => r.accountId === 'auto');
  assert.equal(autoRow.netReduction, 525);
  assert.equal(autoRow.principalPaid, 525);
  assert.equal(autoRow.interestPaid, 100);
});

test('unknown loan split is not treated as confirmed principal and yields honest Account Health guidance', () => {
  const loanDebts = [{ id: 'mort', name: 'Home Mortgage', category: 'Mortgage', minimumPayment: 1800 }];
  const recap = summarizeMonthlyDebtRecap({
    month: '2026-11',
    debts: loanDebts,
    strategy: 'snowball',
    currencyCode: 'USD',
    transactions: [tx('payment', 1800, '2026-11', 'mort')],
  });

  assert.equal(recap.totalDebtPaid, 1800);
  assert.equal(recap.principalPaid, 0);
  assert.equal(recap.debtBalanceDown, 0);
  assert.equal(recap.hasUnknownLoanSplit, true);
  assert.equal(recap.accountHealth.tone, 'neutral');
  assert.equal(recap.accountHealth.headline, 'Balances held steady — even a small extra payment starts the drop.');

  const emptyRecap = summarizeMonthlyDebtRecap({
    month: '2026-11',
    debts: loanDebts,
    strategy: 'snowball',
    currencyCode: 'USD',
    transactions: [],
  });
  assert.equal(emptyRecap.accountHealth.headline, 'Record a payment this month to see your progress.');
});

test('MonthlyRecapView scopes paid down totals across 3 scopes, milestones, scheduled dots, and preserves snapshot navigation', () => {
  const src = readFileSync(new URL('../src/components/MonthlyRecapView.tsx', import.meta.url), 'utf8');
  assert.equal(SNAPSHOT_PAID_DOWN_SCOPE_LABELS.credit_cards, 'Credit Cards');
  assert.equal(SNAPSHOT_PAID_DOWN_SCOPE_LABELS.non_mortgage, 'Cards & Loans');
  assert.equal(SNAPSHOT_PAID_DOWN_SCOPE_LABELS.all, 'All Debt');
  assert.match(src, /<AccountMark name=\{account\.name\} category=\{account\.category\}/);
  assert.match(src, /Paid down/);
  assert.match(src, /\$\{paidCount\} of \$\{allScheduledRows\.length\} paid so far/);
  assert.match(src, /useState<SnapshotPaidDownScope>\('credit_cards'\)/);
  assert.match(src, /SNAPSHOT_PAID_DOWN_SCOPE_LABELS\[scope\]/);
  assert.match(src, /availableScopes\.length > 1/);
  assert.match(src, /resolveAvailableSnapshotPaidDownScopes\(debts, archivedPaidOffDebtIds, accountRows\.map\(row => row\.category\)\)/);
  assert.match(src, /resolveEffectiveSnapshotPaidDownScope\(paidDownScope, availableScopes\)/);
  assert.match(src, /availableScopes\.map\(scope =>[\s\S]*?onPress=\{\(\) => setPaidDownScope\(scope\)\}/);
  assert.match(src, /calculateScopedSnapshotGoalPercent\(\{/);
  assert.match(src, /accessibilityRole="radio" accessibilityState=\{\{ checked: selected \}\}/);
  assert.match(src, /goalPercent >= 100 \? 'Goal met'/);
  assert.match(src, /onOpenScheduled\?\.\(month\)[\s\S]*?>Schedule<\/Text>/);
  assert.match(src, /const heroEndingBalance = paidDownRows\.reduce\(\(sum, row\) => sum \+ row\.endingBalance, 0\)/);
  assert.match(src, /const heroDebtBalanceDown = paidDownRows\.reduce\(\(sum, row\) => sum \+ row\.netReduction, 0\)/);
  assert.match(src, /const paidPercent = \(\(totalStarting - totalRemaining\) \/ totalStarting\) \* 100/);
  assert.match(src, /const target = \[25, 50, 75, 100\]\.find\(value => paidPercent < value\)/);
  assert.match(src, /resolveMilestoneGapLabel\(accountRows, debts, effectiveScope, currencySymbol\)/);
  assert.match(src, /if \(tx\.date\.slice\(0, 7\) <= month\) continue/);
  assert.match(src, /const endingMinor = Math\.max\(0, currentMinor - afterDeltaMinor\)/);
  assert.match(src, /endingBalance: row\.endingBalance/);
  assert.match(src, /paidFraction: paidCount \/ allScheduledRows\.length/);
  assert.match(src, /healthStrip\.paidFraction !== null[\s\S]*?healthStrip\.paidFraction \* 100/);
  assert.doesNotMatch(src, /allScheduledRows\.slice\(0, 8\)/);
  assert.doesNotMatch(src, /formatCurrency\(paidTotal[\s\S]*?chevronRight/);
  assert.match(src, /transactionsAccountIds: useMatched && latest\.accountId !== accountId \? \[\] : \[`debt:\$\{accountId\}`\]/);
  assert.match(src, /snapshotSelectedMonth: month/);
  assert.match(src, /accessibilityLabel=\{monthLong\}[\s\S]*?\{monthShort\}/);
  assert.match(src, /<AppIcon name="chevronLeft"/);
  assert.match(src, /<AppIcon name="chevronRight"/);
  assert.doesNotMatch(src, /Loan split missing|Mortgage escrow|Principal unknown|Split needed/);
});

test('3-scope Snapshot helpers resolve available scopes, graceful 0-card fallbacks, cycling, and category matching', () => {
  const card = { id: 'card', name: 'Visa', category: 'Credit card', balance: 1200, minimumPayment: 60 };
  const archivedCard = { id: 'old-card', name: 'Old Card', category: 'Credit card', balance: 0, minimumPayment: 25 };
  const loan = { id: 'loan', name: 'Auto Loan', category: 'Auto loan', balance: 8500, minimumPayment: 240 };
  const mortgage = { id: 'mort', name: 'Home Mortgage', category: 'Mortgage', balance: 210000, minimumPayment: 1500 };

  assert.equal(matchesSnapshotPaidDownScope('Credit card', 'credit_cards'), true);
  assert.equal(matchesSnapshotPaidDownScope('Personal loan', 'credit_cards'), false);
  assert.equal(matchesSnapshotPaidDownScope('Mortgage', 'credit_cards'), false);
  assert.equal(matchesSnapshotPaidDownScope('Credit card', 'non_mortgage'), true);
  assert.equal(matchesSnapshotPaidDownScope('Auto loan', 'non_mortgage'), true);
  assert.equal(matchesSnapshotPaidDownScope('Mortgage', 'non_mortgage'), false);
  assert.equal(matchesSnapshotPaidDownScope('Mortgage', 'all'), true);

  // All 7 scope combinations
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([card, loan, mortgage]), ['credit_cards', 'non_mortgage', 'all']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([card, loan]), ['credit_cards', 'non_mortgage']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([card, mortgage]), ['credit_cards', 'all']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([card]), ['credit_cards']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([loan, mortgage]), ['non_mortgage', 'all']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([loan]), ['non_mortgage']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([mortgage]), ['all']);
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([]), ['all']);

  // Archived card excluded unless present in historical month rowCategories
  assert.deepEqual(resolveAvailableSnapshotPaidDownScopes([archivedCard, loan], ['old-card']), ['non_mortgage']);
  assert.deepEqual(
    resolveAvailableSnapshotPaidDownScopes([archivedCard, loan], ['old-card'], ['Credit card', 'Auto loan']),
    ['credit_cards', 'non_mortgage'],
  );

  // Effective scope resolution & 0-credit-card fallback
  assert.equal(resolveEffectiveSnapshotPaidDownScope('credit_cards', ['credit_cards', 'non_mortgage', 'all']), 'credit_cards');
  assert.equal(resolveEffectiveSnapshotPaidDownScope('credit_cards', ['non_mortgage', 'all']), 'non_mortgage');
  assert.equal(resolveEffectiveSnapshotPaidDownScope('credit_cards', ['all']), 'all');
  assert.equal(resolveEffectiveSnapshotPaidDownScope('non_mortgage', ['credit_cards', 'all']), 'credit_cards');
  assert.equal(resolveEffectiveSnapshotPaidDownScope('credit_cards', []), 'all');

  // Scope cycling
  const three = ['credit_cards', 'non_mortgage', 'all'];
  assert.equal(getNextSnapshotPaidDownScope('credit_cards', three), 'non_mortgage');
  assert.equal(getNextSnapshotPaidDownScope('non_mortgage', three), 'all');
  assert.equal(getNextSnapshotPaidDownScope('all', three), 'credit_cards');
  assert.equal(getNextSnapshotPaidDownScope('credit_cards', ['credit_cards', 'all']), 'all');
  assert.equal(getNextSnapshotPaidDownScope('all', ['credit_cards', 'all']), 'credit_cards');
  assert.equal(getNextSnapshotPaidDownScope('credit_cards', ['non_mortgage', 'all']), 'all');
  assert.equal(getNextSnapshotPaidDownScope('credit_cards', ['credit_cards']), 'credit_cards');
  assert.equal(getNextSnapshotPaidDownScope('credit_cards', []), 'all');
});

test('calculateScopedSnapshotGoalPercent computes scoped targets across all 3 scopes with explicit or derived extra', () => {
  const mixedDebts = [
    { id: 'c1', name: 'Card 1', category: 'Credit card', balance: 1500, minimumPayment: 100 },
    { id: 'c2', name: 'Archived Card', category: 'Credit card', balance: 0, minimumPayment: 50 },
    { id: 'l1', name: 'Personal Loan', category: 'Personal loan', balance: 5000, minimumPayment: 300 },
    { id: 'm1', name: 'Mortgage', category: 'Mortgage', balance: 200000, minimumPayment: 1600 },
  ];
  const archivedIds = ['c2'];

  // Explicit extraMonthlyPayment = 150 => targets: credit_cards = 250, non_mortgage = 550, all = 2150
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'credit_cards',
      paidInScope: 200,
      debts: mixedDebts,
      archivedPaidOffDebtIds: archivedIds,
      plannedMonthlyPayment: 550,
      extraMonthlyPayment: 150,
    }),
    80,
  );
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'non_mortgage',
      paidInScope: 550,
      debts: mixedDebts,
      archivedPaidOffDebtIds: archivedIds,
      plannedMonthlyPayment: 550,
      extraMonthlyPayment: 150,
    }),
    100,
  );
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'all',
      paidInScope: 1075,
      debts: mixedDebts,
      archivedPaidOffDebtIds: archivedIds,
      plannedMonthlyPayment: 550,
      extraMonthlyPayment: 150,
    }),
    50,
  );

  // Omitted extraMonthlyPayment derives extra = max(0, plannedMonthlyPayment - activeNonMortgageMins) = max(0, 550 - 400) = 150
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'credit_cards',
      paidInScope: 250,
      debts: mixedDebts,
      archivedPaidOffDebtIds: archivedIds,
      plannedMonthlyPayment: 550,
    }),
    100,
  );
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'all',
      paidInScope: 2150,
      debts: mixedDebts,
      archivedPaidOffDebtIds: archivedIds,
      plannedMonthlyPayment: 550,
    }),
    100,
  );

  // Invalid / missing plannedMonthlyPayment or zero scoped target returns null
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'credit_cards',
      paidInScope: 100,
      debts: mixedDebts,
      plannedMonthlyPayment: 0,
      extraMonthlyPayment: 50,
    }),
    null,
  );
  assert.equal(
    calculateScopedSnapshotGoalPercent({
      scope: 'credit_cards',
      paidInScope: 100,
      debts: [{ id: 'm1', name: 'Mortgage', category: 'Mortgage', balance: 200000, minimumPayment: 1600 }],
      plannedMonthlyPayment: 1600,
      extraMonthlyPayment: 0,
    }),
    null,
  );
});


test('agreement-only debt month remains reachable even after debts and transactions are removed', () => {
  const entry = { goalKind: 'debt_extra', targetMinorUnits: 0, savingsGoalId: null, savingsGoalNameSnapshot: null, agreedAt: '', agreedByUserId: '' };
  assert.equal(resolveFirstTrackedMonth([], [], '2026-11', { '2026-09': entry }), '2026-09');
  assert.equal(resolveFirstTrackedMonth([], [], '2026-11'), '2026-11');
  assert.equal(evaluateMonthlyFollowThrough(entry, 0), 'met');
  assert.equal(evaluateMonthlyFollowThrough(entry, 1), 'ahead');
  assert.equal(evaluateMonthlyFollowThrough({ ...entry, targetMinorUnits: 2 }, 1), 'short');
});

test('cycle extra uses applies-to month while recap extra uses posting month', () => {
  const transactions = [tx('payment', 160, '2026-10', 'a', { appliesToDate: '2026-11-15' }), tx('payment', 500, '2026-11', 'a', { isPending: true }), tx('payment', 500, '2026-11', 'a', { deletedAt: '2026-11-20' })];
  assert.equal(calculateMonthlyCycleExtraMinorUnits(transactions, debts, '2026-11', 'USD'), 6000);
  assert.equal(summarize(transactions).extraPaid, 0);
});

test('net saved filters pending, deleted, month and optional goal', () => {
  const transactions = [tx('goal_contribution', 100, '2026-11', null, { savingsGoalId: 'a' }), tx('goal_withdrawal', 30, '2026-11', null, { savingsGoalId: 'a' }), tx('goal_contribution', 20, '2026-11', null, { savingsGoalId: 'b' }), tx('goal_contribution', 50, '2026-11', null, { savingsGoalId: 'a', isPending: true }), tx('goal_withdrawal', 50, '2026-11', null, { savingsGoalId: 'a', deletedAt: 'deleted' }), tx('goal_contribution', 40, '2026-10', null, { savingsGoalId: 'a' })];
  assert.equal(calculateMonthlyNetSavedMinorUnits(transactions, '2026-11', 'a'), 7000);
  assert.equal(calculateMonthlyNetSavedMinorUnits(transactions, '2026-11', null), 9000);
});

test('MonthlyRecapView does not render duplicate monthly extra follow-through UI', () => {
  const source = readFileSync(new URL('../src/components/MonthlyRecapView.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Monthly extra target|Cycle extra|Agreed \\${/);
});
