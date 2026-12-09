/* Native dependencies are loaded only when a caller does not inject them. */
import { isV5Counter, isV5ExtensionsData, isV5ExtensionsPatch, type HouseholdV5ExtensionsSnapshot, type V5ExtensionsData, type V5ExtensionsPatch } from './finance/v5-extensions';
import type { HouseholdContext } from './household-context';
import type { KeyValueStore } from './secure-chunks';

export type V5ExtensionsStatus = 'available' | 'unavailable' | 'error_retryable' | 'unauthorized';
type Failure = { v5Status: Exclude<V5ExtensionsStatus, 'available'>; status: 'error' | 'membership_version_conflict' | 'conflict' | 'rejected' };
export type ReadV5ExtensionsResult = { v5Status: 'available'; status: 'ok'; snapshot: HouseholdV5ExtensionsSnapshot } | Failure;
export type SaveV5ExtensionsResult = { v5Status: 'available'; status: 'saved'; snapshot: HouseholdV5ExtensionsSnapshot } | Failure;
export type AdoptPaydayResult = { v5Status: 'available'; status: 'saved' | 'already_initialized'; snapshot: HouseholdV5ExtensionsSnapshot } | Failure;
export type SavePrimaryIncomeWithPaydayResult = { v5Status: 'available'; status: 'saved'; snapshot: HouseholdV5ExtensionsSnapshot; settingsResult: unknown } | Failure;
type RpcError = { code?: string; message?: string; status?: number } | null;
type RpcClient = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcError }> };
type Payday = { primaryPaydayDate?: string | null; primarySemiMonthlyDays?: [number, number] | null };
export type V5StorageDependencies = {
  client?: RpcClient;
  store?: KeyValueStore;
  clock?: () => number;
  requestId?: () => string;
  purgePayday?: (userId: string, householdId: string) => Promise<void>;
  applyPayday?: (userId: string, schedule: Payday, householdId: string) => Promise<void>;
  saveExplicitZero?: (owner: string, value: boolean) => Promise<void>;
};
const seenEpochs = new Map<string, string>();
const epochKey = (context: HouseholdContext) => `v5-reset-epoch.${[context.userId, context.householdId].map(v => Array.from(v, c => c.codePointAt(0)!.toString(16)).join('-')).join('.')}`;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function fail(error?: RpcError, status: Failure['status'] = 'error'): Failure {
  if (status === 'membership_version_conflict' || error?.code === '42501' || error?.code === 'PGRST301' || error?.status === 401 || error?.status === 403) return { v5Status: 'unauthorized', status };
  if (error?.code === '42883' || error?.code === 'PGRST202') return { v5Status: 'unavailable', status };
  return { v5Status: 'error_retryable', status };
}
function snapshot(raw: unknown, context: HouseholdContext, expectedStatus: string): HouseholdV5ExtensionsSnapshot | null {
  if (!object(raw) || raw.status !== expectedStatus || raw.householdId !== context.householdId
      || String(raw.membershipVersion) !== context.membershipVersion || !isV5Counter(raw.revision)
      || !isV5Counter(raw.resetEpoch) || !isV5Counter(raw.cadenceGeneration)
      || !(raw.lastRequestId === null || typeof raw.lastRequestId === 'string') || !isV5ExtensionsData(raw.data)) return null;
  return { status: 'ok', householdId: context.householdId, membershipVersion: context.membershipVersion,
    revision: raw.revision, resetEpoch: raw.resetEpoch, cadenceGeneration: raw.cadenceGeneration, lastRequestId: raw.lastRequestId, data: raw.data };
}
async function client(deps: V5StorageDependencies): Promise<RpcClient> {
  return deps.client ?? (await import('./auth')).getSupabaseClient();
}
async function purge(context: HouseholdContext, deps: V5StorageDependencies) {
  if (deps.purgePayday) return deps.purgePayday(context.userId, context.householdId);
  return (await import('./onboarding-storage')).purgeLocalPaydayScheduleCaches(context.userId, context.householdId, deps.store);
}
async function apply(context: HouseholdContext, data: V5ExtensionsData, deps: V5StorageDependencies) {
  if (deps.applyPayday) return deps.applyPayday(context.userId, data, context.householdId);
  return (await import('./onboarding-storage')).applyConfirmedRemotePaydaySchedule(context.userId, data, context.householdId, deps.store);
}
async function publish(context: HouseholdContext, value: HouseholdV5ExtensionsSnapshot, deps: V5StorageDependencies) {
  if (BigInt(value.resetEpoch) > 0n) {
    await purge(context, deps);
    if (value.data.primaryPaydayDate != null || value.data.primarySemiMonthlyDays != null) await apply(context, value.data, deps);
  } else if (Object.hasOwn(value.data, 'primaryPaydayDate') || Object.hasOwn(value.data, 'primarySemiMonthlyDays')) {
    await apply(context, value.data, deps);
  }
  const key = epochKey(context);
  if (deps.store) await deps.store.setItem(key, value.resetEpoch);
  else {
    const secure = await import('expo-secure-store');
    await secure.setItemAsync(key, value.resetEpoch);
  }
  seenEpochs.set(key, value.resetEpoch);
}
async function rpc(context: HouseholdContext, name: string, args: Record<string, unknown>, deps: V5StorageDependencies) {
  try { return await (await client(deps)).rpc(name, { p_household_id: context.householdId, ...args }); }
  catch (error) { return { data: null, error: object(error) ? error as RpcError : null }; }
}
export function canAdoptLegacyPrimaryPayday(value: HouseholdV5ExtensionsSnapshot): boolean {
  return value.revision === '0' && value.resetEpoch === '0' && value.cadenceGeneration === '0'
    && !Object.hasOwn(value.data, 'primaryPaydayDate') && !Object.hasOwn(value.data, 'primarySemiMonthlyDays');
}
export async function readHouseholdV5Extensions(context: HouseholdContext, deps: V5StorageDependencies = {}): Promise<ReadV5ExtensionsResult> {
  const result = await rpc(context, 'debtfree_read_household_v5_extensions', { p_expected_membership_version: context.membershipVersion }, deps);
  if (object(result.data) && result.data.status === 'membership_version_conflict') return fail(null, 'membership_version_conflict');
  const value = snapshot(result.data, context, 'ok');
  if (result.error || !value) return fail(result.error);
  try { await publish(context, value, deps); } catch { return fail(); }
  return { v5Status: 'available', status: 'ok', snapshot: value };
}
async function requestId(deps: V5StorageDependencies): Promise<string> {
  return deps.requestId?.() ?? (await import('expo-crypto')).randomUUID();
}
export async function saveHouseholdV5Extensions(context: HouseholdContext, expectedRevision: string, patch: V5ExtensionsPatch, deps: V5StorageDependencies = {}, clientRequestId?: string): Promise<SaveV5ExtensionsResult> {
  if (!isV5ExtensionsPatch(patch) || !isV5Counter(expectedRevision)) throw new Error('Invalid V5 extensions patch or revision');
  if (context.role === 'viewer') return fail(null, 'membership_version_conflict');
  clientRequestId ??= await requestId(deps);
  const result = await rpc(context, 'debtfree_save_household_v5_extensions', { p_expected_revision: expectedRevision, p_expected_membership_version: context.membershipVersion, p_client_request_id: clientRequestId, p_patch: patch }, deps);
  if (object(result.data) && result.data.status === 'membership_version_conflict') return fail(null, 'membership_version_conflict');
  const value = snapshot(result.data, context, 'saved');
  if (!result.error && value && value.lastRequestId === clientRequestId && BigInt(value.revision) === BigInt(expectedRevision) + 1n) {
    try { await publish(context, value, deps); } catch { return fail(); }
    return { v5Status: 'available', status: 'saved', snapshot: value };
  }
  if (result.error?.code === 'P0001') return fail(result.error, 'conflict');
  const classified = fail(result.error);
  if (classified.v5Status !== 'error_retryable') return classified;
  const recovered = await readHouseholdV5Extensions(context, deps);
  if (recovered.status === 'ok' && recovered.snapshot.lastRequestId === clientRequestId && BigInt(recovered.snapshot.revision) === BigInt(expectedRevision) + 1n) return { v5Status: 'available', status: 'saved', snapshot: recovered.snapshot };
  return recovered.status === 'ok' ? classified : recovered;
}
export async function adoptLegacyPrimaryPayday(context: HouseholdContext, schedule: Payday, deps: V5StorageDependencies = {}, clientRequestId?: string): Promise<AdoptPaydayResult> {
  if (!isV5ExtensionsData(schedule)) throw new Error('Invalid payday schedule');
  if (context.role === 'viewer') return fail(null, 'membership_version_conflict');
  clientRequestId ??= await requestId(deps);
  const result = await rpc(context, 'debtfree_adopt_legacy_primary_payday', { p_expected_membership_version: context.membershipVersion, p_client_request_id: clientRequestId, p_payday_date: schedule.primaryPaydayDate ?? null, p_semi_monthly_days: schedule.primarySemiMonthlyDays ?? null }, deps);
  if (object(result.data) && result.data.status === 'membership_version_conflict') return fail(null, 'membership_version_conflict');
  const status = object(result.data) ? result.data.status : null;
  if (status !== 'saved' && status !== 'already_initialized') return fail(result.error);
  const value = snapshot(result.data, context, status);
  if (result.error || !value) return fail(result.error);
  try {
    await publish(context, value, deps);
    if (status === 'saved' && !Object.hasOwn(value.data, 'primaryPaydayDate') && !Object.hasOwn(value.data, 'primarySemiMonthlyDays')) {
      await apply(context, value.data, deps);
    }
  } catch { return fail(); }
  return { v5Status: 'available', status, snapshot: value };
}
export async function savePrimaryIncomeWithPayday(context: HouseholdContext, input: { expectedSettingsRevision: string; expectedV5Revision: string; settings: Record<string, unknown>; schedule: Payday; incomeExplicitZero?: boolean; incomeExplicitZeroOwnerKey?: string }, deps: V5StorageDependencies = {}, clientRequestId?: string): Promise<SavePrimaryIncomeWithPaydayResult> {
  if (!isV5Counter(input.expectedSettingsRevision) || !isV5Counter(input.expectedV5Revision) || !isV5ExtensionsData(input.schedule)) throw new Error('Invalid income save');
  if (context.role === 'viewer') return fail(null, 'membership_version_conflict');
  clientRequestId ??= await requestId(deps);
  const result = await rpc(context, 'debtfree_save_primary_income_with_payday', { p_expected_settings_revision: input.expectedSettingsRevision, p_expected_v5_revision: input.expectedV5Revision, p_expected_membership_version: context.membershipVersion, p_client_request_id: clientRequestId, p_settings: input.settings, p_payday_date: input.schedule.primaryPaydayDate ?? null, p_semi_monthly_days: input.schedule.primarySemiMonthlyDays ?? null }, deps);
  const raw = object(result.data) ? result.data : null;
  if (raw?.status === 'membership_version_conflict') return fail(null, 'membership_version_conflict');
  if (raw?.status === 'conflict' || raw?.status === 'rejected') return fail(null, raw.status);
  if (result.error?.code === 'P0001') return fail(result.error, 'conflict');
  let value = raw?.status === 'saved' && raw.householdId === context.householdId && String(raw.membershipVersion) === context.membershipVersion ? snapshot(raw.v5Extensions, context, 'ok') : null;
  let settingsResult: unknown = raw?.settingsResult;
  if (result.error || !value || value.lastRequestId !== clientRequestId) {
    const classified = fail(result.error);
    if (classified.v5Status !== 'error_retryable') return classified;
    const settings = await rpc(context, 'debtfree_get_household_settings', {}, deps);
    const extensions = await rpc(context, 'debtfree_read_household_v5_extensions', { p_expected_membership_version: context.membershipVersion }, deps);
    const settingsData = object(settings.data) ? settings.data : null;
    const rev = settingsData?.revision;
    value = snapshot(extensions.data, context, 'ok');
    if (settings.error || extensions.error || settingsData?.status !== 'ok' || settingsData.householdId !== context.householdId || String(settingsData.membershipVersion) !== context.membershipVersion || !isV5Counter(String(rev)) || BigInt(String(rev)) !== BigInt(input.expectedSettingsRevision) + 1n || !value || value.lastRequestId !== clientRequestId) return classified;
    settingsResult = settingsData;
  }
  try {
    await publish(context, value, deps);
    if (!Object.hasOwn(value.data, 'primaryPaydayDate') && !Object.hasOwn(value.data, 'primarySemiMonthlyDays')) {
      await apply(context, value.data, deps);
    }
    if (input.incomeExplicitZero !== undefined) {
      const explicitZeroOwner = input.incomeExplicitZeroOwnerKey ?? `${context.userId}:${context.householdId}`;
      if (deps.saveExplicitZero) await deps.saveExplicitZero(explicitZeroOwner, input.incomeExplicitZero);
      else await (await import('./tracking-mode')).saveIncomeExplicitZero(explicitZeroOwner, input.incomeExplicitZero, deps.store);
    }
  } catch { return fail(); }
  return { v5Status: 'available', status: 'saved', snapshot: value, settingsResult };
}
