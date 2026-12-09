import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePromoShield as evaluate, buildPromoShieldReminderPayloads as reminders, formatMergedPromoBadge as badge } from '../src/finance/promo-shield.ts';
import { promoShieldFingerprint } from '../src/finance/v5-extensions.ts';
import { readFileSync } from 'node:fs';
const promo = { promoApr: 0, postPromoApr: 24.99, promoEndDate: '2027-05-15' };
const entry = (overrides = {}) => ({ offerType: 'intro_apr', offerFingerprint: promoShieldFingerprint(promo), promoBalanceMinorUnits: null, accruedDeferredInterestMinorUnits: null, statementAsOfDate: null, ...overrides });
const input = (overrides = {}) => ({ debtId: 'card', category: 'Credit card', active: true, debtBalanceMinorUnits: 93000, debtBalanceVerified: true, dueDay: 10, promo, shieldEntry: entry(), householdTimeZone: 'UTC', todayYmd: '2027-03-10', ...overrides });
test('intro falls back to verified balance and suppresses unavailable balance', () => {
  const result = evaluate(input()); assert.equal(result.status, 'on_track'); assert.equal(result.eligibleDueDates, 3); assert.equal(result.monthlyTargetMinorUnits, 31000); assert.equal(result.label, '~$310/mo est.');
  for (const change of [{ debtBalanceMinorUnits: 0 }, { debtBalanceMinorUnits: null }, { debtBalanceVerified: false }, { shieldEntry: entry({ promoBalanceMinorUnits: 0 }) }]) assert.equal(evaluate(input(change)).status, 'hidden');
});
test('deferred requires explicit positive balance and valid fresh statement', () => {
  const deferred = x => entry({ offerType: 'deferred_interest', ...x });
  for (const x of [{}, { promoBalanceMinorUnits: 0, statementAsOfDate: '2027-03-10' }, { promoBalanceMinorUnits: 50000 }, { promoBalanceMinorUnits: 50000, statementAsOfDate: 'invalid' }]) assert.equal(evaluate(input({ shieldEntry: deferred(x) })).label, 'Terms needed');
  assert.equal(evaluate(input({ shieldEntry: deferred({ promoBalanceMinorUnits: 50000, statementAsOfDate: '2027-02-02' }) })).label, 'Update statement');
  assert.equal(evaluate(input({ shieldEntry: deferred({ promoBalanceMinorUnits: 50000, statementAsOfDate: '2027-02-03' }) })).targetMinorUnits, 50000);
});
test('inclusive cutoff, due today, paid today, and end states', () => {
  assert.equal(evaluate(input({ todayYmd: '2027-05-10' })).eligibleDueDates, 1);
  const paid = evaluate(input({ todayYmd: '2027-05-10', paidToday: true })); assert.equal(paid.status, 'due_now'); assert.equal(paid.label, 'Due now · $930');
  assert.equal(evaluate(input({ todayYmd: '2027-05-11' })).status, 'due_now');
  assert.equal(evaluate(input({ todayYmd: '2027-05-16' })).label, 'Promo ended'); assert.deepEqual(reminders(input({ todayYmd: '2027-05-16' })), []);
});
test('schedule respects overrides and paid acknowledgements', () => {
  const schedule = { firstDueDate: '2027-03-10', terms: [{ effectiveMonth: '2027-03', dueDay: 10, amount: { currency: 'USD', minorUnits: 100 } }], acknowledgedPaidCycles: ['2027-03'], cycleDueDayOverrides: { '2027-04': null, '2027-05': 9 } };
  assert.equal(evaluate(input({ schedule })).eligibleDueDates, 1);
});
test('future trigger freshness determines numeric versus generic reminders', () => {
  const todayYmd = '2027-04-17';
  const custom = entry({ promoBalanceMinorUnits: 60000, statementAsOfDate: '2027-03-14' });
  const old = reminders(input({ todayYmd, shieldEntry: custom })).find(x => x.daysBefore === 14);
  assert.equal(old.reminderType, 'generic_deadline'); assert.match(old.body, /update balance/); assert.doesNotMatch(old.body, /\$/);
  const fresh = reminders(input({ todayYmd, shieldEntry: { ...custom, statementAsOfDate: '2027-04-15' } })).find(x => x.daysBefore === 14);
  assert.equal(fresh.reminderType, 'numeric'); assert.match(fresh.body, /\$/); assert.equal(fresh.occurrenceKey, 'promo_shield:card:2027-05-15:14d');
  assert.equal(reminders(input({ todayYmd, shieldEntry: entry() })).find(x => x.daysBefore === 14).reminderType, 'numeric');
});
test('mismatched offer and ineligible account hide shield and reminders', () => {
  for (const change of [{ shieldEntry: entry({ offerFingerprint: { ...promoShieldFingerprint(promo), postPromoAprThousandths: 1 } }) }, { active: false }, { category: 'Personal loan' }, { promo: null }]) { assert.equal(evaluate(input(change)).status, 'hidden'); assert.deepEqual(reminders(input(change)), []); }
});
test('merged badge preserves all offer details and disabled exact baseline', () => {
  const evaluation = evaluate(input()); const disabled = badge({ promo, shieldEnabled: false, evaluation, shieldEntry: entry() });
  const short = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${promo.promoEndDate}T12:00:00`));
  assert.deepEqual(disabled, { text: `0% → 24.99% ${short}`, accessibilityLabel: `0% → 24.99% ${short}` });
  for (const result of [badge({ promo, shieldEnabled: true, evaluation, shieldEntry: entry() }), badge({ promo, shieldEnabled: true, evaluation: { ...evaluation, status: 'terms_needed', label: 'Terms needed' }, shieldEntry: entry({ offerType: 'deferred_interest' }) })]) for (const text of [result.text, result.accessibilityLabel]) { assert.match(text, /0%/); assert.match(text, /24\.99%/); assert.ok(text.includes(short)); }
  assert.equal(badge({ promo, shieldEnabled: true, evaluation }).text, disabled.text);
});
test('Debt screen gates shield editing and exposes one accessible merged badge', () => {
  const screen = readFileSync(new URL('../src/screens/DebtScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useCapability\('promo_shield'\)/);
  assert.match(screen, /shieldEditable = canEdit && promoShieldEnabled && Boolean\(v5Available\) && Boolean\(onSavePromoShieldEntry\)/);
  assert.match(screen, /formatMergedPromoBadge\(\{ promo, shieldEnabled: promoShieldEnabled && Boolean\(v5Available\), evaluation, shieldEntry \}\)/);
  assert.match(screen, /accessibilityLabel=\{badge\.accessibilityLabel\}[^>]*>\{badge\.text\}/);
  assert.match(screen, /if \(shieldEditable && \(shieldEntry \|\| \(!promo && selectedShield\)\)\) await onSavePromoShieldEntry/);
  const payoff = readFileSync(new URL('../src/finance/payoff.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(payoff, /promo-shield|promoShieldTermsByDebtId/);
});
