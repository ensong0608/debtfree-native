import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks, createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SHARED_SETTINGS_FIELDS } from '../src/settings-contract.ts';
import {
  calculateMonthIncomeForSource,
  calculateTotalGrossMonthlyIncomeForMonth,
  calculateTotalMonthlyIncomeForMonth,
  createDefaultOnboardingData,
  getNextPaydayDate,
  getPaydayCountInMonth,
  getPaydaysInMonth,
  normalizeSemiMonthlyDays,
  sanitizeIncomePaydayFields,
} from '../src/onboarding-domain.ts';

const onboardingStorageMocks = new Map([
  ['./components/appearance-theme', 'export const appearanceStorageKeys={};'],
  ['./notifications', 'export const requestLocalNotificationPermission=async()=>{};'],
  ['expo-secure-store', "export const WHEN_UNLOCKED_THIS_DEVICE_ONLY='device';export const getItemAsync=k=>globalThis.__paydayFixture.storage.get(k)??null;export const setItemAsync=(k,v)=>{globalThis.__paydayFixture.storage.set(k,v)};export const deleteItemAsync=k=>{globalThis.__paydayFixture.storage.delete(k)};"],
  ['expo-crypto', "export const randomUUID=()=> 'payday-test-generation';"],
  ['./auth', 'export const createSessionVerification=()=>({});export const getSupabaseClient=()=>({});'],
  ['./finance-storage', 'export const assertHouseholdFinanceContextReady=async()=>{};export const clearUserFinanceStorage=async()=>{};export const clearUserFinanceStorageForAccountDeletion=async()=>{};export const deleteAccountHistoryWithCommit=async()=>{};export const loadFinanceRecords=async()=>({});'],
  ['./dev/local-acceptance', 'export const isLocalAcceptanceOwner=()=>false;export const saveLocalAcceptanceFixture=async x=>x;'],
  ['./household-service', 'export const loadVerifiedHouseholdContext=async()=>({});'],
]);
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/src/onboarding-storage.ts') && onboardingStorageMocks.has(specifier)) {
    return { url: `data:text/javascript,${encodeURIComponent(onboardingStorageMocks.get(specifier))}`, shortCircuit: true };
  }
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const path = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(path))) return next(path.href, context);
  }
  return next(specifier, context);
} });
globalThis.__paydayFixture = { storage: new Map() };
const { persistedHouseholdSettings, savePrimaryIncomePaydaySchedule, loadPrimaryIncomePaydaySchedule } =
  createRequire(import.meta.url)('../src/onboarding-storage.ts');

test('biweekly month totals follow exact paydays, including a three-payday month', () => {
  const data = {
    ...createDefaultOnboardingData('payday-user'),
    primaryIncomeAmount: 1000,
    primaryGrossIncomeAmount: 1200,
    primaryPayFrequency: 'biweekly',
    primaryPaydayDate: '2026-10-02',
    additionalIncomes: [{
      id: 'side', name: 'Side work', amount: 500, grossAmount: 600,
      frequency: 'biweekly', monthlyAmount: 1000, paydayDate: '2026-10-02',
    }],
  };

  assert.deepEqual(getPaydaysInMonth('2026-11', 'biweekly', '2026-10-02'), ['2026-11-13', '2026-11-27']);
  assert.deepEqual(getPaydaysInMonth('2026-10', 'biweekly', '2026-10-02'), ['2026-10-02', '2026-10-16', '2026-10-30']);
  assert.equal(calculateTotalMonthlyIncomeForMonth(data, '2026-11'), 3000);
  assert.equal(calculateTotalGrossMonthlyIncomeForMonth(data, '2026-11'), 3600);
  assert.equal(calculateTotalMonthlyIncomeForMonth(data, '2026-10'), 4500);
  assert.equal(calculateTotalGrossMonthlyIncomeForMonth(data, '2026-10'), 5400);
});

test('weekly month totals use four or five exact paydays', () => {
  const paydayDate = '2026-06-01';
  assert.deepEqual(getPaydaysInMonth('2026-06', 'weekly', paydayDate), [
    '2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29',
  ]);
  assert.deepEqual(getPaydaysInMonth('2026-07', 'weekly', paydayDate), [
    '2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27',
  ]);
  assert.equal(calculateMonthIncomeForSource(1000, 'weekly', '2026-06', paydayDate), 5000);
  assert.equal(calculateMonthIncomeForSource(1000, 'weekly', '2026-07', paydayDate), 4000);
});

test('semi-monthly days are normalized and clamped at month ends', () => {
  assert.deepEqual(getPaydaysInMonth('2026-04', 'twice_monthly', null, [1, 15]), ['2026-04-01', '2026-04-15']);
  assert.deepEqual(getPaydaysInMonth('2026-02', 'twice_monthly', null, [15, 31]), ['2026-02-15', '2026-02-28']);
  assert.deepEqual(getPaydaysInMonth('2028-02', 'twice_monthly', null, [15, 31]), ['2028-02-15', '2028-02-29']);
  assert.deepEqual(normalizeSemiMonthlyDays([20, 5]), [5, 20]);
  assert.deepEqual(normalizeSemiMonthlyDays([35, 35]), [1, 15]);
  assert.deepEqual(normalizeSemiMonthlyDays(), [1, 15]);
});

test('monthly payday day 31 clamps to the last day of February and April', () => {
  assert.deepEqual(getPaydaysInMonth('2026-02', 'monthly', '2026-01-31'), ['2026-02-28']);
  assert.deepEqual(getPaydaysInMonth('2026-04', 'monthly', '2026-01-31'), ['2026-04-30']);
});

test('missing anchors use conservative standard paycheck counts', () => {
  assert.deepEqual(getPaydaysInMonth('2026-10', 'weekly'), []);
  assert.deepEqual(getPaydaysInMonth('2026-10', 'biweekly'), []);
  assert.deepEqual(getPaydaysInMonth('2026-10', 'monthly'), []);
  assert.equal(getPaydayCountInMonth('2026-10', 'weekly'), 4);
  assert.equal(getPaydayCountInMonth('2026-10', 'biweekly'), 2);
  assert.equal(getPaydayCountInMonth('2026-10', 'twice_monthly'), 2);
  assert.equal(getPaydayCountInMonth('2026-10', 'monthly'), 1);
  assert.equal(calculateMonthIncomeForSource(1200, 'weekly', '2026-10'), 4800);
  assert.equal(calculateMonthIncomeForSource(2400, 'biweekly', '2026-10'), 4800);
  assert.equal(calculateMonthIncomeForSource(5200, 'monthly', '2026-10'), 5200);
});

test('next payday handles month and year boundaries', () => {
  assert.equal(getNextPaydayDate('2026-12-26', 'biweekly', '2026-12-25'), '2027-01-08');
  assert.equal(getNextPaydayDate('2026-12-16', 'twice_monthly', null, [1, 15]), '2027-01-01');
  assert.equal(getNextPaydayDate('2026-02-01', 'monthly', '2026-01-31'), '2026-02-28');
  assert.equal(getNextPaydayDate('2026-12-01', 'weekly'), null);
});

test('payday fields survive sanitization and JSON storage round trips', () => {
  const data = {
    ...createDefaultOnboardingData('payday-user'),
    primaryPaydayDate: '2026-02-28',
    primarySemiMonthlyDays: [1, 15],
    additionalIncomes: [{
      id: 'side', name: 'Side work', amount: 500, frequency: 'twice_monthly', monthlyAmount: 1000,
      paydayDate: '2026-02-15', semiMonthlyDays: [15, 31],
    }],
  };
  const restored = JSON.parse(JSON.stringify(sanitizeIncomePaydayFields(data)));
  assert.equal(restored.primaryPaydayDate, '2026-02-28');
  assert.deepEqual(restored.primarySemiMonthlyDays, [1, 15]);
  assert.equal(restored.additionalIncomes[0].paydayDate, '2026-02-15');
  assert.deepEqual(restored.additionalIncomes[0].semiMonthlyDays, [15, 31]);

  const cleaned = sanitizeIncomePaydayFields({
    ...data,
    primaryPaydayDate: '2026-02-30',
    primarySemiMonthlyDays: [15, 1],
    additionalIncomes: [{ ...data.additionalIncomes[0], paydayDate: 'not-a-date', semiMonthlyDays: [0, 31] }],
  });
  assert.equal(cleaned.primaryPaydayDate, null);
  assert.equal(cleaned.primarySemiMonthlyDays, null);
  assert.equal(cleaned.additionalIncomes[0].paydayDate, null);
  assert.equal(cleaned.additionalIncomes[0].semiMonthlyDays, null);
});

test('household RPC settings payload stays inside the shared allowlist and retains additional income payday fields', () => {
  const data = {
    ...createDefaultOnboardingData('payday-user'),
    householdId: 'payday-household',
    primaryPaydayDate: '2026-02-28',
    primarySemiMonthlyDays: [1, 15],
    additionalIncomes: [{ id: 'side', name: 'Side work', amount: 500, frequency: 'twice_monthly', monthlyAmount: 1000, paydayDate: '2026-02-15', semiMonthlyDays: [15, 31] }],
  };
  const payload = persistedHouseholdSettings(data);
  assert.deepEqual(Object.keys(payload).sort(), SHARED_SETTINGS_FIELDS.filter(field => payload[field] !== undefined).sort());
  assert.equal(Object.hasOwn(payload, 'primaryPaydayDate'), false);
  assert.equal(Object.hasOwn(payload, 'primarySemiMonthlyDays'), false);
  assert.equal(payload.additionalIncomes[0].paydayDate, '2026-02-15');
  assert.deepEqual(payload.additionalIncomes[0].semiMonthlyDays, [15, 31]);
});

test('primary payday schedule persists by household and falls back to memory when secure storage is unavailable', async () => {
  const secureValues = new Map();
  const store = {
    getItem: async key => secureValues.get(key) ?? null,
    setItem: async (key, value) => { secureValues.set(key, value); },
    removeItem: async key => { secureValues.delete(key); },
  };
  await savePrimaryIncomePaydaySchedule('payday-household', { primaryPaydayDate: '2026-02-28', primarySemiMonthlyDays: [1, 15] }, store);
  assert.deepEqual(await loadPrimaryIncomePaydaySchedule('payday-household', store), {
    primaryPaydayDate: '2026-02-28', primarySemiMonthlyDays: [1, 15],
  });

  const unavailable = { getItem: async () => { throw new Error('SecureStore unavailable'); }, setItem: async () => { throw new Error('SecureStore unavailable'); }, removeItem: async () => {} };
  await savePrimaryIncomePaydaySchedule('memory-only-household', { primaryPaydayDate: '2026-03-06', primarySemiMonthlyDays: [5, 20] }, unavailable);
  assert.deepEqual(await loadPrimaryIncomePaydaySchedule('memory-only-household', unavailable), {
    primaryPaydayDate: '2026-03-06', primarySemiMonthlyDays: [5, 20],
  });
});
