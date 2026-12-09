import type { PromoRateTerms } from '../onboarding-domain';
// @ts-ignore TS5097: Node's direct TypeScript loader requires extensions.
import { getObligationCycle, type ObligationSchedule } from './obligation-schedule.ts';
// @ts-ignore TS5097
import { isV5CalendarDate, promoShieldFingerprint, type PromoShieldEntry } from './v5-extensions.ts';
// @ts-ignore TS5097
import { makeMoney, moneyToMajor } from './money.ts';

export type PromoShieldInput = {
  debtId: string;
  category: string;
  active: boolean;
  debtBalanceMinorUnits: number | null;
  debtBalanceVerified: boolean;
  dueDay: number | null;
  promo: PromoRateTerms | null;
  shieldEntry?: PromoShieldEntry | null;
  schedule?: ObligationSchedule | null;
  paidToday?: boolean;
  householdTimeZone: string;
  todayYmd?: string;
  currency?: string;
};
export type PromoShieldEvaluation = {
  status: 'hidden' | 'promo_ended' | 'terms_needed' | 'due_now' | 'on_track';
  label: string;
  eligibleDueDates: number;
  targetMinorUnits: number | null;
  monthlyTargetMinorUnits: number | null;
};
export type PromoShieldReminderPayload = {
  occurrenceKey: string;
  triggerDateYmd: string;
  daysBefore: number;
  reminderType: 'numeric' | 'generic_deadline';
  body: string;
};
const DAY = 86400000;
const empty = (status: PromoShieldEvaluation['status'], label = '', eligibleDueDates = 0): PromoShieldEvaluation =>
  ({ status, label, eligibleDueDates, targetMinorUnits: null, monthlyTargetMinorUnits: null });
function dateMs(ymd: string): number {
  if (!isV5CalendarDate(ymd)) throw new RangeError('Invalid calendar date');
  const [year, month, day] = ymd.split('-').map(Number);
  const date = new Date(0); date.setUTCFullYear(year, month - 1, day); date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}
function addDays(ymd: string, days: number): string {
  return new Date(dateMs(ymd) + days * DAY).toISOString().slice(0, 10);
}
function todayFor(input: PromoShieldInput): string {
  if (input.todayYmd !== undefined) { dateMs(input.todayYmd); return input.todayYmd; }
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: input.householdTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  const today = `${part('year')}-${part('month')}-${part('day')}`; dateMs(today); return today;
}
function matches(input: PromoShieldInput): boolean {
  if (!input.active || input.category !== 'Credit card' || !input.promo) return false;
  const expected = promoShieldFingerprint(input.promo), actual = input.shieldEntry?.offerFingerprint;
  return !actual || (actual.promoAprThousandths === expected.promoAprThousandths && actual.postPromoAprThousandths === expected.postPromoAprThousandths && actual.promoEndDate === expected.promoEndDate);
}
function money(units: number, currency: string): string {
  const amount = moneyToMajor(makeMoney(currency, units));
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined }).format(amount);
}
function dueDates(input: PromoShieldInput, today: string, cutoff: string): number {
  if (cutoff < today) return 0;
  let year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  const last = cutoff.slice(0, 7); let count = 0;
  while (`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}` <= last) {
    const ym = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    let due: string | null = null; let paid = false;
    if (input.schedule) {
      const cycle = getObligationCycle(input.schedule, ym);
      due = cycle?.dueDate ?? null; paid = cycle?.acknowledgedPaid ?? false;
    } else if (Number.isInteger(input.dueDay) && input.dueDay! >= 1 && input.dueDay! <= 31) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      due = `${ym}-${String(Math.min(input.dueDay!, lastDay)).padStart(2, '0')}`;
    }
    if (due && due >= today && due <= cutoff && !paid && !(due === today && input.paidToday === true)) count++;
    if (++month === 13) { month = 1; year++; }
  }
  return count;
}
function statementAge(entry: PromoShieldEntry | null | undefined, today: string): number | null {
  const date = entry?.statementAsOfDate;
  if (!date || !isV5CalendarDate(date)) return null;
  const age = (dateMs(today) - dateMs(date)) / DAY;
  return age < 0 ? null : age;
}
export function evaluatePromoShield(input: PromoShieldInput): PromoShieldEvaluation {
  if (!matches(input) || !input.promo) return empty('hidden');
  const today = todayFor(input), end = input.promo.promoEndDate, entry = input.shieldEntry;
  if (end < today) return empty('promo_ended', 'Promo ended');
  const custom = entry?.promoBalanceMinorUnits ?? null;
  if (entry?.offerType === 'deferred_interest') {
    const age = statementAge(entry, today);
    if (!Number.isSafeInteger(custom) || custom === null || custom <= 0 || age === null || age > 35)
      return empty('terms_needed', age !== null && age > 35 ? 'Update statement' : 'Terms needed');
  }
  const balance = custom ?? input.debtBalanceMinorUnits;
  if (entry?.offerType !== 'deferred_interest' && (!input.debtBalanceVerified || !Number.isSafeInteger(input.debtBalanceMinorUnits) || input.debtBalanceMinorUnits === null)) return empty('hidden');
  if (!Number.isSafeInteger(balance) || balance === null || balance <= 0) return empty('hidden');
  const count = dueDates(input, today, addDays(end, -5));
  if (!count) return { ...empty('due_now', `Due now · ${money(balance, input.currency ?? 'USD')}`), targetMinorUnits: balance };
  const monthly = Math.ceil(balance / count);
  return { status: 'on_track', label: `~${money(monthly, input.currency ?? 'USD')}/mo est.`, eligibleDueDates: count, targetMinorUnits: balance, monthlyTargetMinorUnits: monthly };
}
export function buildPromoShieldReminderPayloads(input: PromoShieldInput): PromoShieldReminderPayload[] {
  if (!matches(input) || !input.promo) return [];
  const today = todayFor(input), end = input.promo.promoEndDate;
  if (end < today) return [];
  const entry = input.shieldEntry;
  return [60, 30, 14, 7].flatMap(daysBefore => {
    const triggerDateYmd = addDays(end, -daysBefore);
    if (triggerDateYmd < today || triggerDateYmd > end) return [];
    const needsStatement = entry?.offerType === 'deferred_interest' || entry?.promoBalanceMinorUnits != null;
    const age = statementAge(entry, triggerDateYmd);
    const fresh = !needsStatement || (age !== null && age <= 35);
    const evaluation = evaluatePromoShield({ ...input, todayYmd: triggerDateYmd, paidToday: triggerDateYmd === today ? input.paidToday : false });
    const numeric = fresh && (evaluation.status === 'on_track' || evaluation.status === 'due_now');
    if (fresh && !numeric) return [];
    return [{ occurrenceKey: `promo_shield:${input.debtId}:${end}:${daysBefore}d`, triggerDateYmd, daysBefore,
      reminderType: numeric ? 'numeric' as const : 'generic_deadline' as const,
      body: `Promo ends in ${daysBefore}d · ${numeric ? evaluation.label : 'update balance'}` }];
  });
}
export function formatMergedPromoBadge(params: { promo: PromoRateTerms; shieldEnabled: boolean; evaluation?: PromoShieldEvaluation | null; shieldEntry?: PromoShieldEntry | null }): { text: string; accessibilityLabel: string } {
  const { promo, shieldEntry, evaluation } = params;
  dateMs(promo.promoEndDate);
  const short = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(dateMs(promo.promoEndDate)));
  const baseline = `${promo.promoApr}% → ${promo.postPromoApr}% ${short}`;
  const fingerprint = promoShieldFingerprint(promo);
  if (!params.shieldEnabled || !shieldEntry || !evaluation || evaluation.status === 'hidden'
    || shieldEntry.offerFingerprint.promoAprThousandths !== fingerprint.promoAprThousandths
    || shieldEntry.offerFingerprint.postPromoAprThousandths !== fingerprint.postPromoAprThousandths
    || shieldEntry.offerFingerprint.promoEndDate !== fingerprint.promoEndDate) return { text: baseline, accessibilityLabel: baseline };
  const tag = evaluation.status === 'terms_needed' ? (evaluation.label === 'Update statement' ? 'Update statement' : 'add terms') : evaluation.status === 'on_track' ? evaluation.label.replace(' est.', '') : evaluation.label;
  const text = `${promo.promoApr}%${shieldEntry.offerType === 'deferred_interest' ? ' (Deferred)' : ''} → ${promo.postPromoApr}% ends ${short} · ${tag}`;
  return { text, accessibilityLabel: text };
}
