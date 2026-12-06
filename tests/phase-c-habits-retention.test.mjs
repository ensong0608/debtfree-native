import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { makeMoney } from '../src/finance/money.ts';
import {
  calculateSubscriptionCreepSummary,
  detectBillPriceHikes,
  checkEntryPriceHike,
  calculateCashflowProjection,
  calculateHouseholdMonthlyCheckIn,
} from '../src/finance/phase-c.ts';
import { calculateEmergencyFundRunway } from '../src/finance/cash-accounts.ts';
import {
  authenticateAppLock,
  formatBiometricError,
  hashAppPin,
  isBiometricsEnabled,
  sanitizePinInput,
  verifyAppPin,
  shouldLockOnForeground,
  loadAppLockConfig,
  saveAppLockConfig,
  getBiometricCapability,
} from '../src/app-lock.ts';
import { isAddExpenseDeepLink } from '../src/widget-bridge.ts';
import {
  hasCustomTabLayout,
  loadTabCardLayout,
  moveCardInOrder,
  parseCardLayoutPreferences,
  resetAllCardLayouts,
  resolveOrderedCardIds,
  saveTabCardLayout,
} from '../src/components/card-layout.ts';
import {
  loadTrackingMode,
  normalizeTrackingMode,
  parseTrackingMode,
  saveTrackingMode,
  subscribeTrackingMode,
  trackingModeStorageKey,
} from '../src/tracking-mode.ts';

const require = createRequire(import.meta.url);
const withAndroidHomeWidget = require('../plugins/with-android-home-widget.js');
const institutionRequire = createRequire(new URL('../src/components/institution-logos.ts', import.meta.url));
globalThis.require = specifier => specifier.endsWith('.png') ? specifier : institutionRequire(specifier);
const { resolveAccountMarkArtwork } = await import('../src/components/institution-logos.ts');

const bill = (extra = {}) => ({
  id: 'b',
  name: 'Stream',
  category: 'subscription',
  amount: makeMoney('USD', 12000),
  dueDay: 15,
  paymentMethod: 'debit',
  active: true,
  autoPost: false,
  createdAt: '2026-01-01T00:00:00Z',
  ...extra,
});

test('legacy bill cadences never crash runway or subscription summaries and biweekly reserves use 26/12', () => {
  const legacyBill = bill({ id: 'fixture-legacy-bill-01', name: 'Synthetic gym pass', amount: makeMoney('USD', 4500) });
  const makeInputs = frequency => ({
    recurringBills: [legacyBill],
    debts: [],
    transactions: [],
    irregularBillScheduleByBillId: { [legacyBill.id]: { frequency } },
  });

  for (const frequency of ['biweekly', 'monthly', 'quarterly', 'semiannual', 'annual', 'every_10_days']) {
    const input = makeInputs(frequency);
    const expected = frequency === 'biweekly' ? 97.5 : frequency === 'quarterly' ? 15 : frequency === 'semiannual' ? 7.5 : frequency === 'annual' ? 3.75 : 45;
    const runway = calculateEmergencyFundRunway({ cashAccounts: [{ id: 'cash', name: 'Checking', accountType: 'checking', balance: 1000 }], recurringBills: input.recurringBills, debts: [], irregularBillScheduleByBillId: input.irregularBillScheduleByBillId });
    assert.equal(runway.monthlyCoreEssentials, expected, frequency);
    const summary = calculateSubscriptionCreepSummary({ ...input, asOfDate: '2026-01-01' });
    assert.equal(summary.monthlyTotal, expected, frequency);
  }

  const annual = calculateSubscriptionCreepSummary({ ...makeInputs('annual'), recurringBills: [bill({ id: 'fixture-legacy-bill-01', amount: makeMoney('USD', 12000) })], asOfDate: '2026-01-01' });
  assert.equal(annual.monthlyTotal, 10);
});

const tx = (amount, date) => ({
  id: `tx-${date}`,
  accountId: null,
  date,
  amount: makeMoney('USD', amount * 100),
  category: 'subscription',
  payee: 'Stream',
  memo: '[bill:b]',
  source: 'manual',
  reconciled: false,
  createdAt: `${date}T00:00:00Z`,
  deletedAt: null,
});

test('subscription creep summary, 30-day renewals, and transaction/bill price-hike alerts', () => {
  const b = bill();
  const transactions = [tx(80, '2026-01-01'), tx(100, '2026-02-01')];
  const p = {
    recurringBills: [b],
    debts: [],
    transactions,
    asOfDate: '2026-03-01',
    irregularBillScheduleByBillId: { b: { frequency: 'annual', nextDueDate: '2026-03-15' } },
  };
  const s = calculateSubscriptionCreepSummary(p);
  assert.equal(s.monthlyTotal, 10);
  assert.equal(s.annualizedTotal, 120);
  assert.equal(s.upcomingRenewals30d[0].date, '2026-03-15');
  assert.equal(s.priceHikes[0].source, 'transaction');

  assert.equal(detectBillPriceHikes({ ...p, transactions: [transactions[1]] })[0].source, 'bill_schedule');

  const txHike = checkEntryPriceHike({ bill: b, candidateAmount: 130, transactions, mode: 'transaction' });
  assert.equal(txHike?.priorAmount, 100);
  assert.equal(txHike?.source, 'transaction');

  const billEditHike = checkEntryPriceHike({ bill: b, candidateAmount: 130, transactions, mode: 'bill_edit' });
  assert.equal(billEditHike?.priorAmount, 120);
  assert.equal(billEditHike?.source, 'bill_schedule');
});

test('cashflow projection excludes credit-card bills, respects due-date overrides across boundaries, and flags tight weeks', () => {
  for (const horizonDays of [30, 60, 90]) {
    const p = {
      horizonDays,
      asOfDate: '2026-03-01',
      cashAccounts: [{ id: 'c', name: 'Checking', accountType: 'checking', balance: 50, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
      primaryIncomeAmount: 0,
      primaryPayFrequency: 'monthly',
      additionalIncomes: [],
      recurringBills: [bill({ amount: makeMoney('USD', 10000) }), bill({ id: 'card', paymentMethod: 'credit' })],
      debts: [],
      transactions: [],
    };
    const s = calculateCashflowProjection(p);
    assert.equal(s.hasCashAccounts, true);
    assert.ok(s.tightWeeks.some(w => w.status === 'deficit'));
    assert.ok(s.events.every(e => e.id !== 'card'));
    assert.equal(s.totalInflows, 0);
  }

  // Due-date override moving March 10 bill forward to March 28 should still appear when asOfDate is March 25.
  const movedIntoWindow = calculateCashflowProjection({
    horizonDays: 30,
    asOfDate: '2026-03-25',
    cashAccounts: [{ id: 'c', name: 'Checking', accountType: 'checking', balance: 200, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    primaryIncomeAmount: 0,
    primaryPayFrequency: 'monthly',
    additionalIncomes: [],
    recurringBills: [bill({ id: 'rent', name: 'Rent', dueDay: 10, amount: makeMoney('USD', 15000) })],
    debts: [],
    transactions: [],
    obligationSchedules: {
      'bill:rent': {
        firstDueDate: '2026-03-10',
        acknowledgedPaidCycles: [],
        terms: [{ effectiveMonth: '2026-03', dueDay: 10, amount: makeMoney('USD', 15000) }],
        cycleDueDayOverrides: { '2026-03': 28 },
      },
    },
  });
  assert.ok(movedIntoWindow.events.some(e => e.id === 'rent' && e.date === '2026-03-28'));

  // Calendar-anchored biweekly paydays remain identical regardless of which day the user opens the forecast.
  const dayA = calculateCashflowProjection({
    horizonDays: 30,
    asOfDate: '2026-03-01',
    cashAccounts: [],
    primaryIncomeAmount: 1500,
    primaryPayFrequency: 'biweekly',
    additionalIncomes: [],
    recurringBills: [],
    debts: [],
    transactions: [],
  });
  const dayB = calculateCashflowProjection({
    horizonDays: 30,
    asOfDate: '2026-03-02',
    cashAccounts: [],
    primaryIncomeAmount: 1500,
    primaryPayFrequency: 'biweekly',
    additionalIncomes: [],
    recurringBills: [],
    debts: [],
    transactions: [],
  });
  assert.deepEqual(
    dayA.events.filter(e => e.kind === 'income').map(e => e.date),
    dayB.events.filter(e => e.kind === 'income' && e.date <= '2026-03-31').map(e => e.date),
  );
});

test('cashflow projection does not repeat a deficit warning while the balance only carries over', () => {
  const projection = calculateCashflowProjection({
    horizonDays: 28,
    asOfDate: '2026-03-01',
    cashAccounts: [{ id: 'c', name: 'Checking', accountType: 'checking', balance: 50, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    primaryIncomeAmount: 0,
    primaryPayFrequency: 'monthly',
    additionalIncomes: [],
    recurringBills: [bill({ id: 'rent', name: 'Rent', dueDay: 15, amount: makeMoney('USD', 10000) })],
    debts: [],
    transactions: [],
  });

  const deficitWeeks = projection.tightWeeks.filter(week => week.status === 'deficit');
  assert.equal(deficitWeeks.length, 1);
  assert.equal(deficitWeeks[0].minBalance, -50);
});

test('shared household monthly check-in summarizes income, spending, savings rate, and goal progress', () => {
  const s = calculateHouseholdMonthlyCheckIn({
    month: '2026-03',
    monthlyIncome: 1000,
    transactions: [],
    debts: [],
    recurringBills: [],
    savingsGoals: [
      {
        id: 'g',
        name: 'Rainy day',
        category: 'emergency_fund',
        active: true,
        savedAmount: 200,
        targetAmount: 1000,
        monthlyContributionTarget: 100,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    memberCount: 2,
    householdName: 'Home',
  });
  assert.equal(s.month, '2026-03');
  assert.equal(s.netSaved, 1000);
  assert.equal(s.savingsRatePercent, 100);
  assert.equal(s.isSharedHousehold, true);
  assert.equal(s.topGoal?.progressPercent, 20);
  assert.equal(s.status, 'on_track');
});

test('household monthly check-in uses cycle months and labels debt paydown separately from overspending', () => {
  const earlyPayment = {
    ...tx(80, '2026-11-21'),
    category: 'debit_spending',
    appliesToDate: '2026-12-01',
  };
  const december = calculateHouseholdMonthlyCheckIn({
    month: '2026-12',
    monthlyIncome: 100,
    transactions: [earlyPayment],
    debts: [],
    recurringBills: [],
    savingsGoals: [],
  });
  const november = calculateHouseholdMonthlyCheckIn({
    month: '2026-11',
    monthlyIncome: 100,
    transactions: [earlyPayment],
    debts: [],
    recurringBills: [],
    savingsGoals: [],
  });
  assert.equal(december.livingSpending, 80);
  assert.equal(november.livingSpending, 0);

  const minOnlyShortfall = calculateHouseholdMonthlyCheckIn({
    month: '2026-11',
    monthlyIncome: 100,
    transactions: [
      { ...tx(80, '2026-11-10'), category: 'debit_spending' },
      { ...tx(50, '2026-11-15'), id: 'card-payment', accountId: 'card', category: 'payment' },
    ],
    debts: [{ id: 'card', name: 'Card', category: 'Credit card', balance: 1000, minimumPayment: 50, dueDay: 15 }],
    recurringBills: [],
    savingsGoals: [],
  });
  assert.equal(minOnlyShortfall.status, 'overspent');

  const paydown = calculateHouseholdMonthlyCheckIn({
    month: '2026-11',
    monthlyIncome: 100,
    transactions: [
      { ...tx(80, '2026-11-10'), category: 'debit_spending' },
      { ...tx(75, '2026-11-15'), id: 'card-payment', accountId: 'card', category: 'payment' },
    ],
    debts: [{ id: 'card', name: 'Card', category: 'Credit card', balance: 1000, minimumPayment: 50, dueDay: 15 }],
    recurringBills: [],
    savingsGoals: [],
  });
  assert.equal(paydown.livingSpending, 80);
  assert.equal(paydown.debtPaydown, 75);
  assert.equal(paydown.spending, 155);
  assert.equal(paydown.status, 'extra_paydown');
});

test('card layout helpers resolve and persist order-only custom layouts with an in-memory store', async () => {
  assert.deepEqual(resolveOrderedCardIds(['home', 'budget', 'progress'], ['progress', 'unknown', 'progress']), ['progress', 'home', 'budget']);
  assert.deepEqual(moveCardInOrder(['home', 'budget', 'progress'], 'home', 'progress'), ['budget', 'progress', 'home']);
  assert.deepEqual(moveCardInOrder(['home', 'budget'], 'missing', 'budget'), ['home', 'budget']);
  assert.equal(hasCustomTabLayout({ order: ['budget', 'home'] }, ['home', 'budget']), true);
  assert.equal(hasCustomTabLayout({ order: ['home'] }, ['home', 'budget']), false);
  assert.deepEqual(
    parseCardLayoutPreferences(JSON.stringify({ version: 1, tabs: { home: { order: ['progress', 'home'], hiddenIds: ['budget'] } } })),
    { version: 1, tabs: { home: { order: ['progress', 'home'] } } },
  );

  const values = new Map();
  const store = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
  };
  await saveTabCardLayout('user-card-layout', 'home', { order: ['progress', 'progress', 'home'] }, store);
  assert.deepEqual(await loadTabCardLayout('user-card-layout', 'home', store), { order: ['progress', 'home'] });
  await resetAllCardLayouts('user-card-layout', store);
  assert.deepEqual(await loadTabCardLayout('user-card-layout', 'home', store), { order: [] });
});

test('trackingMode helpers normalize defaults, persist cleanly, and notify subscribers', async () => {
  assert.equal(normalizeTrackingMode(undefined), 'debt');
  assert.equal(normalizeTrackingMode('invalid'), 'debt');
  assert.equal(parseTrackingMode(null), 'debt');
  assert.equal(parseTrackingMode('debt'), 'debt');
  assert.equal(parseTrackingMode('assets'), 'all');
  assert.equal(parseTrackingMode('all'), 'all');
  assert.ok(!trackingModeStorageKey('user:1').includes(':'));

  const values = new Map();
  const store = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
  };
  assert.equal(await loadTrackingMode('user-1', store), 'debt');

  const events = [];
  const unsubscribe = subscribeTrackingMode('user-1', mode => events.push(mode));
  await saveTrackingMode('user-1', 'assets', store);
  assert.equal(await loadTrackingMode('user-1', store), 'all');
  await saveTrackingMode('user-1', 'debt', store);
  assert.equal(await loadTrackingMode('user-1', store), 'debt');
  unsubscribe();
  await saveTrackingMode('user-1', 'all', store);
  assert.deepEqual(events, ['all', 'debt']);
});

test('Citi account-name variants resolve to the Citi mark', () => {
  assert.equal(resolveAccountMarkArtwork('Citi1'), 'citi');
  assert.equal(resolveAccountMarkArtwork('Citi Costco'), 'citi');
});

test('app lock PIN hashing, storage, biometrics flags, foreground grace period, and Node fallback work safely', async () => {
  const memory = new Map();
  const store = {
    getItem: async k => memory.get(k) ?? null,
    setItem: async (k, v) => { memory.set(k, v); },
  };
  assert.equal(sanitizePinInput('12a3-4 5678'), '123456');
  const pinHash = await hashAppPin('4829', 'salt-1');
  const config = { enabled: true, pinHash: pinHash.toUpperCase(), pinSalt: 'salt-1', biometricsEnabled: false, updatedAt: '2026-11-26T00:00:00Z' };
  await saveAppLockConfig('user-1', config, store);
  const loaded = await loadAppLockConfig('user-1', store);
  assert.equal(loaded?.enabled, true);
  assert.equal(loaded?.biometricsEnabled, false);
  assert.equal(isBiometricsEnabled(loaded), false);
  assert.equal(isBiometricsEnabled({ enabled: true, pinHash: null, pinSalt: null, updatedAt: '2026-11-26T00:00:00Z' }), true);
  assert.equal(await verifyAppPin(loaded, '4829'), true);
  assert.equal(await verifyAppPin(loaded, '0000'), false);
  assert.equal(shouldLockOnForeground(1000, 3000, 3000), false);
  assert.equal(shouldLockOnForeground(1000, 4500, 3000), true);

  const capability = await getBiometricCapability();
  assert.equal(capability.available, false);
  assert.equal(capability.biometricKind, 'none');

  const fpCap = await getBiometricCapability({
    hasHardwareAsync: async () => true,
    isEnrolledAsync: async () => true,
    supportedAuthenticationTypesAsync: async () => [1],
    authenticateAsync: async () => ({ success: true }),
  });
  assert.equal(fpCap.enrolled, true);
  assert.equal(fpCap.biometricKind, 'fingerprint');

  const authFail = await authenticateAppLock({
    promptMessage: 'Unlock BitLess',
    fallbackLabel: 'Use App PIN',
    adapter: {
      hasHardwareAsync: async () => true,
      isEnrolledAsync: async () => false,
      supportedAuthenticationTypesAsync: async () => [1],
      authenticateAsync: async () => ({ success: false, error: 'not_enrolled' }),
    },
  });
  assert.equal(authFail.success, false);
  assert.equal(authFail.error, 'not_enrolled');
  assert.match(formatBiometricError(authFail.error), /device Settings/i);
});

test('Android home widget config plugin and add-expense deep link helpers', () => {
  assert.equal(isAddExpenseDeepLink('com.debtfree.native.test://add-expense'), true);
  assert.equal(isAddExpenseDeepLink('bitless://invite/abc'), false);

  const manifest = withAndroidHomeWidget.ensureWidgetManifest({
    manifest: { application: [{ $: {} }] },
  });
  assert.equal(manifest.manifest.application[0].receiver[0].$['android:name'], '.DFNBitLessWidgetProvider');
  assert.equal(manifest.manifest.application[0].receiver[0].$['android:exported'], 'true');

  const mainApp = withAndroidHomeWidget.ensureWidgetMainApplicationRegistration(
    'PackageList(this).packages.apply {\n        }',
  );
  assert.ok(mainApp.includes('add(DFNWidgetStoragePackage())'));
  assert.ok(withAndroidHomeWidget.buildWidgetProviderKotlin('com.debtfree.nativetest', 'com.debtfree.native.test').includes('com.debtfree.native.test://add-expense'));
});
