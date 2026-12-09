import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks, createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyV5ExtensionsPatch, isV5CalendarDate, isV5Counter, isV5ExtensionsData, isV5ExtensionsPatch, promoShieldFingerprint } from '../src/finance/v5-extensions.ts';

const onboardingMocks = new Map([
  ['react-native', `export const PermissionsAndroid = {}; export const Platform = { OS: 'android' };`],
  ['expo-secure-store', `export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1; export const getItemAsync = async () => null; export const setItemAsync = async () => {}; export const deleteItemAsync = async () => {};`],
  ['expo-crypto', `export const randomUUID = () => 'test';`],
  ['./auth', `export const getSupabaseClient = () => ({}); export const createSessionVerification = () => ({});`],
  ['./finance-storage', `export const assertHouseholdFinanceContextReady = async () => {}; export const clearUserFinanceStorageForAccountDeletion = async () => {}; export const deleteAccountHistoryWithCommit = async () => {}; export const loadFinanceRecords = async () => {};`],
  ['./dev/local-acceptance', `export const isLocalAcceptanceOwner = () => false; export const saveLocalAcceptanceFixture = async () => {};`],
  ['./household-service', `export const loadVerifiedHouseholdContext = async () => ({});`],
]);
registerHooks({ resolve(specifier, context, nextResolve) {
  if (context.parentURL?.endsWith('/src/onboarding-storage.ts') && onboardingMocks.has(specifier)) return { url: `data:text/javascript,${encodeURIComponent(onboardingMocks.get(specifier))}`, shortCircuit: true };
  if (context.parentURL?.endsWith('/src/v5-extensions-storage.ts') && specifier === './finance/v5-extensions') return nextResolve(new URL('./finance/v5-extensions.ts', context.parentURL).href, context);
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const resolved = new URL(`${specifier}.ts`, context.parentURL);
    if (existsSync(fileURLToPath(resolved))) return nextResolve(resolved.href, context);
  }
  return nextResolve(specifier, context);
} });
const { readHouseholdV5Extensions, saveHouseholdV5Extensions, savePrimaryIncomeWithPayday, canAdoptLegacyPrimaryPayday } = await import('../src/v5-extensions-storage.ts');

const entry = { goalKind: 'debt_extra', targetMinorUnits: 0, savingsGoalId: null, savingsGoalNameSnapshot: null, agreedAt: '2026-01-01T00:00:00Z', agreedByUserId: 'user' };

test('canonical cadence, dates, and counters', () => {
  assert.equal(isV5ExtensionsData({ syncedPrimaryPayFrequency: 'twice_monthly', primarySemiMonthlyDays: [1, 31] }), true);
  assert.equal(isV5ExtensionsData({ syncedPrimaryPayFrequency: 'semimonthly' }), false);
  assert.equal(isV5CalendarDate('2024-02-29'), true);
  assert.equal(isV5CalendarDate('2025-02-29'), false);
  assert.equal(isV5Counter('9223372036854775805'), true);
  assert.equal(isV5Counter('9223372036854775806'), false);
  assert.equal(isV5Counter('01'), false);
});

test('public patches reject payday fields and malformed entries at runtime', () => {
  for (const key of ['primaryPaydayDate', 'primarySemiMonthlyDays', 'syncedPrimaryPayFrequency', 'unknown']) {
    assert.equal(isV5ExtensionsPatch({ [key]: null }), false);
    assert.throws(() => applyV5ExtensionsPatch({}, { [key]: null }), /Invalid V5 extensions patch/);
  }
  assert.equal(isV5ExtensionsPatch({ monthlyFollowThroughByMonth: { '2026-13': null } }), false);
  assert.equal(isV5ExtensionsPatch({ promoShieldTermsByDebtId: { card: null } }), true);
  assert.equal(isV5ExtensionsPatch({ promoShieldTermsByDebtId: null }), false);
});

test('offer fingerprint uses the existing APR thousandths convention', () => {
  assert.deepEqual(promoShieldFingerprint({ promoApr: 1.234, postPromoApr: 24.99, promoEndDate: '2028-02-29' }),
    { promoAprThousandths: 1234, postPromoAprThousandths: 24990, promoEndDate: '2028-02-29' });
  assert.throws(() => promoShieldFingerprint({ promoApr: Infinity, postPromoApr: 0, promoEndDate: '2028-02-29' }));
});

test('patch omission preserves entries, null removes, and oldest months are evicted', () => {
  const months = Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`${2024 + Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`, entry]));
  const initial = { monthlyFollowThroughByMonth: months };
  const result = applyV5ExtensionsPatch(initial, { monthlyFollowThroughByMonth: { '2026-01': entry } });
  assert.equal(Object.keys(result.monthlyFollowThroughByMonth).length, 24);
  assert.equal(result.monthlyFollowThroughByMonth['2024-01'], undefined);
  assert.deepEqual(applyV5ExtensionsPatch(initial, {}), initial);
  assert.equal(applyV5ExtensionsPatch(initial, { monthlyFollowThroughByMonth: { '2024-01': null } }).monthlyFollowThroughByMonth['2024-01'], undefined);
});

const context = { userId: 'user', householdId: 'house', membershipVersion: '1', role: 'owner' };
const snap = (overrides = {}) => ({ status: 'ok', householdId: 'house', membershipVersion: '1', revision: '0', resetEpoch: '0', cadenceGeneration: '0', lastRequestId: null, data: {}, ...overrides });
const storage = () => ({ getItem: async () => null, setItem: async () => {}, removeItem: async () => {} });
const clientOf = fn => ({ rpc: async (name, args) => fn(name, args) });

test('a first read after reset purges before publishing and blocks adoption', async () => {
  const events = [];
  const deps = { client: clientOf(() => ({ data: snap({ resetEpoch: '1' }), error: null })), store: { ...storage(), setItem: async () => events.push('epoch') }, purgePayday: async () => events.push('purge') };
  const result = await readHouseholdV5Extensions(context, deps);
  assert.deepEqual(events, ['purge', 'epoch']);
  assert.equal(result.status, 'ok');
  assert.equal(canAdoptLegacyPrimaryPayday(result.snapshot), false);
  assert.equal(canAdoptLegacyPrimaryPayday(snap()), true);
  assert.equal(canAdoptLegacyPrimaryPayday(snap({ data: { primaryPaydayDate: null } })), false);
});

test('reset purge removes dedicated, memory and onboarding fallback payday anchors', async () => {
  const { savePrimaryIncomePaydaySchedule, loadPrimaryIncomePaydaySchedule, purgeLocalPaydayScheduleCaches } = createRequire(import.meta.url)('../src/onboarding-storage.ts');
  const values = new Map();
  const store = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => values.set(key, value), removeItem: async key => values.delete(key) };
  const encode = text => Array.from(text, c => c.codePointAt(0).toString(16)).join('-');
  const fallbackKey = `debtfree-onboarding-v2.${encode('user')}.${encode('house')}`;
  const paydayKey = `debtfree-primary-payday-v1.${encode('house')}`;
  values.set(fallbackKey, JSON.stringify({ primaryPaydayDate: '2026-12-01', primarySemiMonthlyDays: [1, 15], selectedPlan: 'premium' }));
  await savePrimaryIncomePaydaySchedule('house', { primaryPaydayDate: '2026-12-01' }, store);
  assert.ok(values.has(paydayKey));
  await purgeLocalPaydayScheduleCaches('user', 'house', store);
  assert.equal(await loadPrimaryIncomePaydaySchedule('house', store), null);
  assert.equal(values.has(paydayKey), false);
  assert.deepEqual(JSON.parse(values.get(fallbackKey)), { selectedPlan: 'premium' });
});

test('RPC availability and permission failures remain distinct', async () => {
  for (const [code, expected] of [['42883', 'unavailable'], ['PGRST202', 'unavailable'], ['42501', 'unauthorized'], ['NETWORK', 'error_retryable']]) {
    const result = await readHouseholdV5Extensions(context, { client: clientOf(() => ({ data: null, error: { code } })), store: storage() });
    assert.equal(result.v5Status, expected);
  }
  const viewer = await saveHouseholdV5Extensions({ ...context, role: 'viewer' }, '0', {}, { requestId: () => 'req' });
  assert.equal(viewer.v5Status, 'unauthorized');
  await assert.rejects(saveHouseholdV5Extensions(context, '0', { primaryPaydayDate: null }, { requestId: () => 'req' }), /Invalid/);
});

test('lost income response requires both revision and request ID before local writes', async () => {
  for (const [revision, request, expected] of [['5', 'req', true], ['4', 'req', false], ['5', 'other', false]]) {
    const events = [];
    const client = clientOf(name => name === 'debtfree_save_primary_income_with_payday' ? { data: null, error: { code: 'NETWORK' } }
      : name === 'debtfree_get_household_settings' ? { data: { status: 'ok', householdId: 'house', membershipVersion: '1', revision }, error: null }
        : { data: snap({ revision: '2', lastRequestId: request, data: { primaryPaydayDate: '2026-12-01' } }), error: null });
    const result = await savePrimaryIncomeWithPayday(context, { expectedSettingsRevision: '4', expectedV5Revision: '1', settings: {}, schedule: { primaryPaydayDate: '2026-12-01' }, incomeExplicitZero: true }, { client, store: storage(), requestId: () => 'req', applyPayday: async () => events.push('payday'), saveExplicitZero: async owner => events.push(`zero:${owner}`) });
    assert.equal(result.status === 'saved', expected);
    assert.deepEqual(events, expected ? ['payday', 'zero:user:house'] : []);
  }
});

test('income conflicts never update local state', async () => {
  for (const response of [{ data: { status: 'conflict' }, error: null }, { data: null, error: { code: 'P0001' } }, { data: { status: 'membership_version_conflict' }, error: null }]) {
    const events = [];
    const result = await savePrimaryIncomeWithPayday(context, { expectedSettingsRevision: '0', expectedV5Revision: '0', settings: {}, schedule: {}, incomeExplicitZero: false }, { client: clientOf(() => response), store: storage(), requestId: () => 'req', applyPayday: async () => events.push('payday'), saveExplicitZero: async () => events.push('zero') });
    assert.notEqual(result.status, 'saved');
    assert.deepEqual(events, []);
  }
});

test('epoch-0 confirmed remote schedule and explicit null clear synchronize local cache while absent keys preserve adoption', async () => {
  const applied = [];
  const depsFor = data => ({
    client: clientOf(() => ({ data: snap({ resetEpoch: '0', revision: data ? '1' : '0', data: data ?? {} }), error: null })),
    store: storage(),
    applyPayday: async (_u, schedule) => applied.push(schedule),
  });
  await readHouseholdV5Extensions(context, depsFor(undefined));
  assert.equal(applied.length, 0);
  await readHouseholdV5Extensions(context, depsFor({ primaryPaydayDate: '2026-12-15', primarySemiMonthlyDays: null }));
  await readHouseholdV5Extensions(context, depsFor({ primaryPaydayDate: null, primarySemiMonthlyDays: null }));
  assert.deepEqual(applied, [
    { primaryPaydayDate: '2026-12-15', primarySemiMonthlyDays: null },
    { primaryPaydayDate: null, primarySemiMonthlyDays: null },
  ]);
});

test('corrupt onboarding fallback JSON is removed cleanly during reset purge without aborting recovery', async () => {
  const { savePrimaryIncomePaydaySchedule, loadPrimaryIncomePaydaySchedule, purgeLocalPaydayScheduleCaches } = createRequire(import.meta.url)('../src/onboarding-storage.ts');
  const values = new Map();
  const store = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => values.set(key, value), removeItem: async key => values.delete(key) };
  const encode = text => Array.from(text, c => c.codePointAt(0).toString(16)).join('-');
  const fallbackKey = `debtfree-onboarding-v2.${encode('user')}.${encode('house')}`;
  values.set(fallbackKey, '{broken-json');
  await savePrimaryIncomePaydaySchedule('house', { primaryPaydayDate: '2026-12-01' }, store);
  await purgeLocalPaydayScheduleCaches('user', 'house', store);
  assert.equal(await loadPrimaryIncomePaydaySchedule('house', store), null);
  assert.equal(values.has(fallbackKey), false);
});
