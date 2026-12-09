import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildObligationNotificationPayloads as build, createScopedMilestoneController, setActiveNotificationScope, clearActiveNotificationScope, clearScopeManagedNotifications, syncManagedNotifications, isLegacyBitlessObligationRequest, evaluateIncomingNotificationBehavior, configureScopeAwareNotificationHandler, loadPromoShieldRemindersEnabled, savePromoShieldRemindersEnabled, resolvePromoShieldReminderState } from '../src/notifications.ts';
const now = new Date(2026, 0, 10, 10);
const prefs = { upcomingReminders: true, overdueAlerts: true };
const row = (id, dueDate, status = 'unpaid') => ({ id, name: id, dueDate, state: { status } });
test('schedules upcoming obligations at 9 AM, within 30 days', () => {
  const result = build([row('bill', '2026-01-12'), row('later', '2026-03-01')], { ...prefs, overdueAlerts: false }, now);
  assert.equal(result.length, 1); assert.equal(result[0].date.getDate(), 11); assert.equal(result[0].date.getHours(), 9);
});
test('schedules overdue at the next 9 AM', () => {
  const result = build([row('bill', '2026-01-09')], prefs, now);
  assert.equal(result.length, 1); assert.equal(result[0].date.getDate(), 11); assert.equal(result[0].date.getHours(), 9);
});
test('disabled preferences, paid and pending items are skipped', () => {
  assert.equal(build([row('a', '2026-01-12'), row('b', '2026-01-09')], { upcomingReminders: false, overdueAlerts: false }, now).length, 0);
  assert.equal(build([row('a', '2026-01-12', 'paid'), row('b', '2026-01-09', 'pending_confirmation')], prefs, now).length, 0);
});
test('caps notifications below the iOS limit', () => {
  assert.equal(build(Array.from({ length: 80 }, (_, i) => row(String(i), '2026-01-12')), prefs, now).length, 40);
});

test('schedules a future overdue alert without requiring another app launch', () => {
  const result = build([row('bill', '2026-01-12')], { upcomingReminders: false, overdueAlerts: true }, now);
  assert.equal(result.length, 1); assert.equal(result[0].date.getDate(), 13);
});

test('held foreground milestones cannot cross sign-out or household transitions', async () => {
  const original = { userId: 'user', householdId: 'one', generation: 1 };
  for (const next of [null, { ...original, householdId: 'two', generation: 2 }]) {
    let active = original;
    let presentations = 0;
    let acknowledgments = 0;
    const controller = createScopedMilestoneController({ activeScope: () => active,
      present: () => { presentations++; return true; },
      acknowledge: async () => { acknowledgments++; } });
    const release = controller.hold(original, { id: 'one', title: 'Milestone', body: 'First payment' });
    active = next;
    assert.equal(await release(), false);
    assert.equal(presentations, 0);
    assert.equal(acknowledgments, 0);
  }
});

test('a deferred foreground milestone remains retryable', async () => {
  const scope = { userId: 'user', householdId: 'one', generation: 1 };
  let ready = false;
  let acknowledgments = 0;
  const controller = createScopedMilestoneController({ activeScope: () => scope, present: () => ready,
    acknowledge: async () => { acknowledgments++; } });
  const release = controller.hold(scope, { id: 'one', title: 'Milestone', body: 'First payment' });
  assert.equal(await release(), false);
  assert.equal(acknowledgments, 0);
  ready = true;
  assert.equal(await release(), true);
  assert.equal(acknowledgments, 1);
});

const store = () => {
  const values = new Map();
  return { values, getItem: async key => values.get(key) ?? null, setItem: async (key, value) => { values.set(key, value); }, removeItem: async key => { values.delete(key); } };
};
const tag = (userId = 'u', householdId = 'h') => ({ version: 1, userId, householdId, family: 'obligation', occurrenceKey: 'old', reminderType: 'upcoming' });
const request = (identifier, content = {}, trigger = null) => ({ identifier, content, trigger });
function runtime(pending = [], presented = []) {
  const cancelled = [], dismissed = [], scheduled = [];
  const api = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    getAllScheduledNotificationsAsync: async () => pending,
    getPresentedNotificationsAsync: async () => presented,
    cancelScheduledNotificationAsync: async id => { cancelled.push(id); },
    dismissNotificationAsync: async id => { dismissed.push(id); },
    scheduleNotificationAsync: async value => { scheduled.push(value); return `new-${scheduled.length}`; },
    setNotificationHandler: handler => { api.handler = handler; },
  };
  return { api, cancelled, dismissed, scheduled };
}
test('legacy migration requires all four exact ownership signals', async () => {
  const date = new Date(2026, 0, 12, 9);
  const historical = request('legacy', { title: 'Upcoming payment', body: 'Rent is due on 2026-01-12.' }, { type: 'date', date });
  const ambiguous = [request('data', { ...historical.content, data: { other: true } }, historical.trigger),
    request('title', { ...historical.content, title: 'Payment' }, historical.trigger),
    request('body', { ...historical.content, body: 'Rent is due soon.' }, historical.trigger),
    request('time', historical.content, { type: 'calendar', hour: 8, minute: 0 }),
    request('trigger', historical.content, { type: 'interval', hour: 9, minute: 0 })];
  assert.equal(isLegacyBitlessObligationRequest(historical), true);
  assert.equal(isLegacyBitlessObligationRequest({ ...historical, trigger: { type: 'date', value: date.getTime() } }), true);
  assert.equal(isLegacyBitlessObligationRequest({ ...historical, trigger: { type: 'calendar', dateComponents: { hour: 9, minute: 0 } } }), true);
  assert.ok(ambiguous.every(r => !isLegacyBitlessObligationRequest(r)));
  const rt = runtime([historical, ...ambiguous]); const storage = store();
  const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
  await syncManagedNotifications({ scope, obligations: [], promos: [] }, { api: rt.api, store: storage, now });
  assert.deepEqual(rt.cancelled, ['legacy']);
  assert.equal(storage.values.get('bitless_notif_v2_migrated'), '1');
  await syncManagedNotifications({ scope, obligations: [], promos: [] }, { api: rt.api, store: storage, now });
  assert.deepEqual(rt.cancelled, ['legacy']);
});
test('unmanaged requests reduce the priority budget for obligations then promos', async () => {
  for (const [unmanaged, count, expectedObligations, expectedPromos] of [[12, 40, 38, 0], [5, 38, 38, 7], [0, 40, 40, 10]]) {
    const rt = runtime(Array.from({ length: unmanaged }, (_, i) => request(`other-${i}`)));
    const obligations = Array.from({ length: count }, (_, i) => ({ id: String(i), title: 'Upcoming payment', body: 'Bill', date: new Date(2026, 0, 12, 9) }));
    const promos = Array.from({ length: 12 }, (_, i) => ({ occurrenceKey: String(i), triggerDateYmd: '2026-01-15', daysBefore: 14, reminderType: 'numeric', body: 'Deadline' }));
    const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
    await syncManagedNotifications({ scope, obligations, promos }, { api: rt.api, store: store(), now });
    assert.equal(rt.scheduled.filter(p => p.content.data.bitlessManaged.family === 'obligation').length, expectedObligations);
    assert.equal(rt.scheduled.filter(p => p.content.data.bitlessManaged.family === 'promo_shield').length, expectedPromos);
    assert.ok(rt.scheduled.every(p => p.content.data.bitlessManaged.userId === 'u' && p.trigger.date.getHours() === 9));
    assert.deepEqual(rt.cancelled, []);
  }
});
test('cross-scope arrivals are suppressed and dismissed with SDK 58 behavior', async () => {
  const rt = runtime(); const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
  await configureScopeAwareNotificationHandler(rt.api);
  const notification = { request: request('wrong', { data: { bitlessManaged: tag('other') } }) };
  assert.deepEqual(await rt.api.handler.handleNotification(notification), { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false });
  assert.deepEqual(rt.dismissed, ['wrong']);
  assert.deepEqual(await evaluateIncomingNotificationBehavior({ request: request('ok', { data: { bitlessManaged: tag() } }) }, scope, rt.api.dismissNotificationAsync), { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false });
});
test('sign-out and household switch clear managed pending and presented items only', async () => {
  for (const next of [null, { userId: 'u', householdId: 'new' }]) {
    const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
    const rt = runtime([request('managed', { data: { bitlessManaged: tag() } }), request('unmanaged')], [{ request: request('tray', { data: { bitlessManaged: tag() } }) }, { request: request('other-tray') }]);
    const clearing = clearScopeManagedNotifications(scope, { api: rt.api, store: store() });
    if (next) setActiveNotificationScope(next);
    await clearing;
    assert.deepEqual(rt.cancelled, ['managed']); assert.deepEqual(rt.dismissed, ['tray']);
  }
});
test('promo preference defaults to opt-in and distinguishes permission failures', async () => {
  const storage = store();
  assert.equal(await loadPromoShieldRemindersEnabled('u/\u00e9', storage), true);
  await savePromoShieldRemindersEnabled('u/\u00e9', false, storage);
  assert.equal(storage.values.get('bitless_promo_shield_reminders_v1.752fc3a9'), 'false');
  assert.equal(await loadPromoShieldRemindersEnabled('u/\u00e9', storage), false);
  await savePromoShieldRemindersEnabled('u/\u00e9', true, storage);
  assert.equal(await loadPromoShieldRemindersEnabled('u/\u00e9', storage), true);
  for (const [params, expected] of [[{ optedIn: false, permission: 'denied' }, 'opted_out'], [{ optedIn: true, permission: 'denied' }, 'os_denied'], [{ optedIn: true, permission: 'unavailable' }, 'transient_error'], [{ optedIn: true, permission: 'granted', error: true }, 'transient_error'], [{ optedIn: true, permission: 'granted' }, 'enabled']]) assert.equal(resolvePromoShieldReminderState(params), expected);
});
test('generation changes during scheduling cancel the in-flight request', async () => {
  const rt = runtime(); const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
  rt.api.scheduleNotificationAsync = async () => { clearActiveNotificationScope(); return 'in-flight'; };
  await syncManagedNotifications({ scope, obligations: [{ id: 'a', title: 'Upcoming payment', body: 'Bill', date: new Date(2026, 0, 12, 9) }], promos: [] }, { api: rt.api, store: store(), now });
  assert.deepEqual(rt.cancelled, ['in-flight']);
});


test('reconciliation retains matching requests and removes stale managed scopes', async () => {
  const date = new Date(2026, 0, 12, 9);
  const existing = { ...tag(), occurrenceKey: `a:Upcoming payment:${date.getTime()}` };
  const rt = runtime([request('keep', { title: 'Upcoming payment', body: 'Bill', data: { bitlessManaged: existing } }, { type: 'date', value: date.getTime() }), request('stale', { data: { bitlessManaged: tag('other') } }), request('unmanaged')]);
  const scope = setActiveNotificationScope({ userId: 'u', householdId: 'h' });
  await syncManagedNotifications({ scope, obligations: [{ id: 'a', title: 'Upcoming payment', body: 'Bill', date }], promos: [] }, { api: rt.api, store: store(), now });
  assert.deepEqual(rt.cancelled, ['stale']); assert.equal(rt.scheduled.length, 0);
});

test('promo preference uses SecureStore-compatible keys and no blanket cancellation', async () => {
  const keys = [];
  const storage = { getItem: async key => { keys.push(key); return null; }, setItem: async key => { keys.push(key); } };
  await loadPromoShieldRemindersEnabled('u/?', storage);
  await savePromoShieldRemindersEnabled('u/?', false, storage);
  assert.ok(keys.every(key => /^[a-zA-Z0-9._-]+$/.test(key)));
  for (const path of ['src/notifications.ts', 'src/OnboardingAndHome.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), /cancelAllScheduledNotificationsAsync/);
  }
});
