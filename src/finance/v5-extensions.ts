import type { PayFrequency, PromoRateTerms } from '../onboarding-domain';

export interface PromoShieldEntry {
  offerType: 'intro_apr' | 'deferred_interest';
  offerFingerprint: { promoAprThousandths: number; postPromoAprThousandths: number; promoEndDate: string };
  promoBalanceMinorUnits: number | null;
  accruedDeferredInterestMinorUnits: number | null;
  statementAsOfDate: string | null;
}
export interface MonthlyFollowThroughEntry {
  goalKind: 'debt_extra' | 'savings_goal';
  targetMinorUnits: number;
  savingsGoalId: string | null;
  savingsGoalNameSnapshot: string | null;
  agreedAt: string;
  agreedByUserId: string;
}
export interface V5ExtensionsData {
  primaryPaydayDate?: string | null;
  primarySemiMonthlyDays?: [number, number] | null;
  syncedPrimaryPayFrequency?: PayFrequency | null;
  promoShieldTermsByDebtId?: Record<string, PromoShieldEntry>;
  monthlyFollowThroughByMonth?: Record<string, MonthlyFollowThroughEntry>;
}
export interface HouseholdV5ExtensionsSnapshot {
  status: 'ok';
  householdId: string;
  membershipVersion: number | string;
  revision: string;
  resetEpoch: string;
  cadenceGeneration: string;
  lastRequestId: string | null;
  data: V5ExtensionsData;
}
export interface V5ExtensionsPatch {
  promoShieldTermsByDebtId?: Record<string, PromoShieldEntry | null>;
  monthlyFollowThroughByMonth?: Record<string, MonthlyFollowThroughEntry | null>;
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const safeInteger = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nullableInteger = (value: unknown) => value === null || safeInteger(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const nullableString = (value: unknown) => value === null || nonempty(value);

export function isV5CalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const days = [31, (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}
export function isV5Month(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value.slice(0, 4) !== '0000';
}
export function isV5Counter(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)
    && (value.length < 19 || (value.length === 19 && value <= '9223372036854775805'));
}
export function promoShieldFingerprint(terms: PromoRateTerms): PromoShieldEntry['offerFingerprint'] {
  const fingerprint = {
    promoAprThousandths: Math.round(terms.promoApr * 1000),
    postPromoAprThousandths: Math.round(terms.postPromoApr * 1000),
    promoEndDate: terms.promoEndDate,
  };
  if (!safeInteger(fingerprint.promoAprThousandths) || !safeInteger(fingerprint.postPromoAprThousandths)
    || !isV5CalendarDate(fingerprint.promoEndDate)) throw new Error('Invalid promotional offer');
  return fingerprint;
}
function isPromo(value: unknown): value is PromoShieldEntry {
  if (!object(value) || !exact(value, ['offerType', 'offerFingerprint', 'promoBalanceMinorUnits', 'accruedDeferredInterestMinorUnits', 'statementAsOfDate'])) return false;
  const fingerprint = value.offerFingerprint;
  return (value.offerType === 'intro_apr' || value.offerType === 'deferred_interest')
    && object(fingerprint) && exact(fingerprint, ['promoAprThousandths', 'postPromoAprThousandths', 'promoEndDate'])
    && safeInteger(fingerprint.promoAprThousandths) && safeInteger(fingerprint.postPromoAprThousandths)
    && isV5CalendarDate(fingerprint.promoEndDate) && nullableInteger(value.promoBalanceMinorUnits)
    && nullableInteger(value.accruedDeferredInterestMinorUnits)
    && (value.statementAsOfDate === null || isV5CalendarDate(value.statementAsOfDate));
}
function isFollowThrough(value: unknown): value is MonthlyFollowThroughEntry {
  return object(value) && exact(value, ['goalKind', 'targetMinorUnits', 'savingsGoalId', 'savingsGoalNameSnapshot', 'agreedAt', 'agreedByUserId'])
    && (value.goalKind === 'debt_extra' || value.goalKind === 'savings_goal') && safeInteger(value.targetMinorUnits)
    && nullableString(value.savingsGoalId) && nullableString(value.savingsGoalNameSnapshot)
    && typeof value.agreedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value.agreedAt)
    && Number.isFinite(Date.parse(value.agreedAt)) && nonempty(value.agreedByUserId);
}
export function isV5ExtensionsData(value: unknown): value is V5ExtensionsData {
  if (!object(value) || Object.keys(value).some(key => !['primaryPaydayDate', 'primarySemiMonthlyDays', 'syncedPrimaryPayFrequency', 'promoShieldTermsByDebtId', 'monthlyFollowThroughByMonth'].includes(key))) return false;
  if (Object.hasOwn(value, 'primaryPaydayDate') && value.primaryPaydayDate !== null && !isV5CalendarDate(value.primaryPaydayDate)) return false;
  if (Object.hasOwn(value, 'primarySemiMonthlyDays') && value.primarySemiMonthlyDays !== null) {
    const days = value.primarySemiMonthlyDays;
    if (!Array.isArray(days) || days.length !== 2 || !days.every(day => Number.isInteger(day) && day >= 1 && day <= 31) || days[0] >= days[1]) return false;
  }
  if (Object.hasOwn(value, 'syncedPrimaryPayFrequency') && value.syncedPrimaryPayFrequency !== null
    && !['weekly', 'biweekly', 'twice_monthly', 'monthly'].includes(value.syncedPrimaryPayFrequency as string)) return false;
  if (Object.hasOwn(value, 'promoShieldTermsByDebtId')) {
    if (!object(value.promoShieldTermsByDebtId) || Object.keys(value.promoShieldTermsByDebtId).length > 100
      || Object.entries(value.promoShieldTermsByDebtId).some(([id, entry]) => !nonempty(id) || !isPromo(entry))) return false;
  }
  if (Object.hasOwn(value, 'monthlyFollowThroughByMonth')) {
    if (!object(value.monthlyFollowThroughByMonth) || Object.keys(value.monthlyFollowThroughByMonth).length > 24
      || Object.entries(value.monthlyFollowThroughByMonth).some(([month, entry]) => !isV5Month(month) || !isFollowThrough(entry))) return false;
  }
  return true;
}

/** Public patches cannot modify the payday fields reserved for the income RPCs. */
export function isV5ExtensionsPatch(value: unknown): value is V5ExtensionsPatch {
  if (!object(value) || Object.keys(value).some(key => !['promoShieldTermsByDebtId', 'monthlyFollowThroughByMonth'].includes(key))) return false;
  if (Object.hasOwn(value, 'promoShieldTermsByDebtId')) {
    if (!object(value.promoShieldTermsByDebtId)
      || Object.entries(value.promoShieldTermsByDebtId).some(([id, entry]) => !nonempty(id) || (entry !== null && !isPromo(entry)))) return false;
  }
  if (Object.hasOwn(value, 'monthlyFollowThroughByMonth')) {
    if (!object(value.monthlyFollowThroughByMonth)
      || Object.entries(value.monthlyFollowThroughByMonth).some(([month, entry]) => !isV5Month(month) || (entry !== null && !isFollowThrough(entry)))) return false;
  }
  return true;
}

/** Apply per-entry null deletes; omitted maps and entries retain their values. */
export function applyV5ExtensionsPatch(current: V5ExtensionsData, patch: V5ExtensionsPatch): V5ExtensionsData {
  if (!isV5ExtensionsData(current) || !isV5ExtensionsPatch(patch)) throw new Error('Invalid V5 extensions patch');
  const next: V5ExtensionsData = { ...current };
  for (const key of ['promoShieldTermsByDebtId', 'monthlyFollowThroughByMonth'] as const) {
    if (!Object.hasOwn(patch, key)) continue;
    const entries: Record<string, PromoShieldEntry | MonthlyFollowThroughEntry> = { ...current[key] };
    for (const [id, value] of Object.entries(patch[key] ?? {})) {
      if (value === null) delete entries[id]; else entries[id] = value;
    }
    if (key === 'monthlyFollowThroughByMonth') {
      for (const month of Object.keys(entries).sort().slice(0, Math.max(0, Object.keys(entries).length - 24))) delete entries[month];
      next.monthlyFollowThroughByMonth = entries as Record<string, MonthlyFollowThroughEntry>;
    } else next.promoShieldTermsByDebtId = entries as Record<string, PromoShieldEntry>;
  }
  if (!isV5ExtensionsData(next)) throw new Error('Invalid V5 extensions data');
  return next;
}
