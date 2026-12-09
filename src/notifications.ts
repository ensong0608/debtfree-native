import type { NotificationPreferences } from './onboarding-domain';
import type { PromoShieldReminderPayload } from './finance/promo-shield';
import type { KeyValueStore } from './secure-chunks';
export type { KeyValueStore } from './secure-chunks';

type Item = { id: string; name: string; dueDate: string; state: { status: string } };
type Preferences = Pick<NotificationPreferences, 'upcomingReminders' | 'overdueAlerts'>;
export type ObligationNotificationPayload = { id: string; title: string; body: string; date: Date };

/** Device-local dates are deliberate: reminders ring at 9 AM where the device is. */
export function buildObligationNotificationPayloads(items: readonly Item[], prefs: Preferences, now: Date): ObligationNotificationPayload[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const horizon = new Date(today); horizon.setDate(horizon.getDate() + 30);
  const result: ObligationNotificationPayload[] = [];
  for (const item of items) {
    if (item.state.status === 'paid' || item.state.status === 'pending_confirmation') continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.dueDate);
    if (!match) continue;
    const due = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (due.getFullYear() !== Number(match[1]) || due.getMonth() !== Number(match[2]) - 1 || due.getDate() !== Number(match[3])) continue;
    if (due > horizon) continue;
    if (due >= today && prefs.upcomingReminders) {
      let date = new Date(due); date.setDate(date.getDate() - 1); date.setHours(9);
      if (date <= now) { date = new Date(due); date.setHours(9); }
      if (date > now) result.push({ id: item.id, title: 'Upcoming payment', body: `${item.name || 'An obligation'} is due on ${item.dueDate}.`, date });
    }
    if (prefs.overdueAlerts) {
      const date = due < today ? new Date(today) : new Date(due);
      if (due >= today) date.setDate(date.getDate() + 1);
      date.setHours(9);
      if (date <= now) date.setDate(date.getDate() + 1);
      result.push({ id: item.id, title: 'Past-due payment', body: `${item.name || 'An obligation'} is past due.`, date });
    }
  }
  return result.sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id)).slice(0, 40);
}

export type PermissionStatus = 'granted' | 'denied' | 'undetermined' | 'unavailable';
async function nativeNotifications() {
  try { return await import('expo-notifications'); } catch { return null; }
}
export async function getLocalNotificationPermissionStatus(): Promise<PermissionStatus> {
  try {
    const api = await nativeNotifications();
    if (!api) return 'unavailable';
    const permission = await api.getPermissionsAsync();
    return permission.granted ? 'granted' : permission.status === 'denied' ? 'denied' : 'undetermined';
  } catch { return 'unavailable'; }
}
export async function requestLocalNotificationPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  try {
    const api = await nativeNotifications();
    if (!api) return 'unavailable';
    const permission = await api.requestPermissionsAsync();
    return permission.granted ? 'granted' : 'denied';
  } catch { return 'unavailable'; }
}

export interface BitlessManagedNotificationData {
  version: 1;
  userId: string;
  householdId: string;
  family: 'obligation' | 'promo_shield' | 'milestone';
  occurrenceKey: string;
  reminderType: string;
}
type Content = { title?: string | null; body?: string | null; data?: Record<string, unknown> | null };
export type ScheduledRequestLike = { identifier: string; content: Content; trigger: unknown };
type PresentedNotificationLike = { request: { identifier: string; content: Content } };
type Behavior = { shouldShowBanner: boolean; shouldShowList: boolean; shouldPlaySound: boolean; shouldSetBadge: boolean };
export interface NotificationApi {
  getAllScheduledNotificationsAsync(): Promise<ScheduledRequestLike[]>;
  cancelScheduledNotificationAsync(id: string): Promise<void>;
  scheduleNotificationAsync(request: { content: { title: string; body: string; data: { bitlessManaged: BitlessManagedNotificationData } }; trigger: { type: unknown; date: Date } }): Promise<string>;
  getPresentedNotificationsAsync(): Promise<PresentedNotificationLike[]>;
  dismissNotificationAsync(id: string): Promise<void>;
  setNotificationHandler(handler: { handleNotification(notification: PresentedNotificationLike): Promise<Behavior> }): void;
  SchedulableTriggerInputTypes: { DATE: unknown };
}
export interface NotificationRuntimeDeps { api?: NotificationApi; store?: KeyValueStore; now?: Date | (() => Date) }
const secureStore: KeyValueStore = {
  async getItem(key) { return (await import('expo-secure-store')).getItemAsync(key); },
  async setItem(key, value) { await (await import('expo-secure-store')).setItemAsync(key, value); },
  async removeItem(key) { await (await import('expo-secure-store')).deleteItemAsync(key); },
};
let activeScope: NotificationScope | null = null;
let generation = 0;
export function setActiveNotificationScope(scope: { userId: string; householdId: string }): NotificationScope {
  activeScope = { ...scope, generation: ++generation };
  return { ...activeScope };
}
export function clearActiveNotificationScope(): number { activeScope = null; return ++generation; }
export function getActiveNotificationScope(): NotificationScope | null { return activeScope ? { ...activeScope } : null; }
function matchesScope(scope: NotificationScope): boolean {
  return activeScope?.userId === scope.userId && activeScope.householdId === scope.householdId && activeScope.generation === scope.generation;
}
function managed(content: Content): BitlessManagedNotificationData | null {
  const value = content.data?.bitlessManaged;
  return value && typeof value === 'object' ? value as BitlessManagedNotificationData : null;
}
export function isLegacyBitlessObligationRequest(request: ScheduledRequestLike): boolean {
  const { content, trigger } = request;
  if (content.data != null && (typeof content.data !== 'object' || Array.isArray(content.data) || Object.keys(content.data).length !== 0)) return false;
  if (content.title === 'Upcoming payment') {
    if (!/is due on \d{4}-\d{2}-\d{2}\.$/.test(content.body ?? '')) return false;
  } else if (content.title === 'Past-due payment') {
    if (!/is past due\.$/.test(content.body ?? '')) return false;
  } else return false;
  if (trigger instanceof Date) return trigger.getHours() === 9 && trigger.getMinutes() === 0;
  if (!trigger || typeof trigger !== 'object') return false;
  const t = trigger as { type?: unknown; hour?: unknown; minute?: unknown; date?: unknown; value?: unknown; dateComponents?: { hour?: unknown; minute?: unknown } };
  if (t.type === 'date' || t.type === 'DATE') {
    const value = t.date ?? t.value;
    const date = value instanceof Date ? value : typeof value === 'number' ? new Date(value) : null;
    return !!date && date.getHours() === 9 && date.getMinutes() === 0;
  }
  if (t.type !== 'calendar' && t.type !== 'CALENDAR') return false;
  const parts = t.dateComponents ?? t;
  return parts.hour === 9 && parts.minute === 0;
}
export async function evaluateIncomingNotificationBehavior(notification: PresentedNotificationLike, scope: NotificationScope | null, dismissFn: (id: string) => Promise<void>): Promise<Behavior> {
  const tag = managed(notification.request.content);
  const blocked = !!tag && (!scope || tag.userId !== scope.userId || tag.householdId !== scope.householdId);
  if (blocked) await dismissFn(notification.request.identifier);
  return { shouldShowBanner: !blocked, shouldShowList: !blocked, shouldPlaySound: !blocked, shouldSetBadge: false };
}
export async function configureScopeAwareNotificationHandler(api?: NotificationApi): Promise<void> {
  const runtime = api ?? await nativeNotifications() as unknown as NotificationApi | null;
  runtime?.setNotificationHandler({ handleNotification: notification => evaluateIncomingNotificationBehavior(notification, getActiveNotificationScope(), id => runtime.dismissNotificationAsync(id)) });
}
let queue: Promise<void> = Promise.resolve();
function enqueue(work: () => Promise<void>): Promise<void> {
  const result = queue.catch(() => {}).then(work);
  queue = result.catch(() => {});
  return result;
}
async function runtimeApi(deps?: NotificationRuntimeDeps): Promise<NotificationApi | null> {
  return deps?.api ?? await nativeNotifications() as unknown as NotificationApi | null;
}
export function clearScopeManagedNotifications(_scope?: { userId: string; householdId: string } | null, deps?: NotificationRuntimeDeps): Promise<void> {
  clearActiveNotificationScope();
  return enqueue(async () => {
    const api = await runtimeApi(deps);
    if (!api) return;
    for (const request of await api.getAllScheduledNotificationsAsync()) if (managed(request.content)) await api.cancelScheduledNotificationAsync(request.identifier);
    for (const notification of await api.getPresentedNotificationsAsync()) if (managed(notification.request.content)) await api.dismissNotificationAsync(notification.request.identifier);
  });
}
export function cancelAllLocalNotifications(): Promise<void> { return clearScopeManagedNotifications(); }
export function syncLocalObligationNotifications(items: readonly Item[], prefs: Preferences): Promise<void> {
  const scope = getActiveNotificationScope();
  if (!scope) return Promise.resolve();
  return syncManagedNotifications({ scope, obligations: buildObligationNotificationPayloads(items, prefs, new Date()), promos: [] });
}
export function syncManagedNotifications(params: { scope: NotificationScope; obligations: readonly ObligationNotificationPayload[]; promos: readonly PromoShieldReminderPayload[] }, deps?: NotificationRuntimeDeps): Promise<void> {
  const scope = { ...params.scope };
  return enqueue(async () => {
    if (!matchesScope(scope)) return;
    const api = await runtimeApi(deps);
    if (!api || !matchesScope(scope)) return;
    const store = deps?.store ?? secureStore;
    const migrated = await store.getItem('bitless_notif_v2_migrated');
    if (!matchesScope(scope)) return;
    const requests = await api.getAllScheduledNotificationsAsync();
    if (!matchesScope(scope)) return;
    const cleaned = new Set<string>();
    if (!migrated) {
      for (const request of requests) {
        if (!isLegacyBitlessObligationRequest(request)) continue;
        await api.cancelScheduledNotificationAsync(request.identifier);
        if (!matchesScope(scope)) return;
        cleaned.add(request.identifier);
      }
      await store.setItem('bitless_notif_v2_migrated', '1');
      if (!matchesScope(scope)) return;
    }
    const unmanagedCount = requests.filter(request => !managed(request.content) && !cleaned.has(request.identifier)).length;
    const budget = Math.max(0, 50 - unmanagedCount);
    const now = typeof deps?.now === 'function' ? deps.now() : deps?.now ?? new Date();
    const obligations = params.obligations.filter(p => p.date > now).slice(0, Math.min(40, budget));
    const promos = params.promos.flatMap(p => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.triggerDateYmd);
      if (!match) return [];
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 9);
      if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3]) || date <= now) return [];
      return [{ ...p, date }];
    }).sort((a, b) => a.date.getTime() - b.date.getTime() || a.occurrenceKey.localeCompare(b.occurrenceKey)).slice(0, Math.min(10, Math.max(0, budget - obligations.length)));
    const desired = [
      ...obligations.map(p => ({ title: p.title, body: p.body, date: p.date, family: 'obligation' as const, occurrenceKey: `${p.id}:${p.title}:${p.date.getTime()}`, reminderType: p.title === 'Upcoming payment' ? 'upcoming' : 'overdue' })),
      ...promos.map(p => ({ title: 'Promo Shield', body: p.body, date: p.date, family: 'promo_shield' as const, occurrenceKey: p.occurrenceKey, reminderType: p.reminderType })),
    ];
    const retained = new Set<string>();
    for (const request of requests) {
      const tag = managed(request.content);
      if (!tag) continue;
      const trigger = request.trigger as { type?: unknown; date?: unknown; value?: unknown; timestamp?: unknown; dateComponents?: { year?: number; month?: number; day?: number; hour?: number; minute?: number; second?: number } } | null;
      const rawDate = trigger instanceof Date ? trigger : trigger?.date ?? trigger?.value ?? trigger?.timestamp;
      const parts = trigger?.type === 'calendar' ? trigger.dateComponents : undefined;
      const time = rawDate instanceof Date ? rawDate.getTime() : typeof rawDate === 'number' || typeof rawDate === 'string' ? new Date(rawDate).getTime() : parts?.year != null && parts.month != null && parts.day != null && parts.hour != null && parts.minute != null ? new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second ?? 0).getTime() : NaN;
      const index = desired.findIndex(p => tag.version === 1 && tag.userId === scope.userId && tag.householdId === scope.householdId && tag.family === p.family && tag.occurrenceKey === p.occurrenceKey && tag.reminderType === p.reminderType && request.content.title === p.title && request.content.body === p.body && time === p.date.getTime());
      if (index >= 0 && !retained.has(String(index))) { retained.add(String(index)); continue; }
      await api.cancelScheduledNotificationAsync(request.identifier);
      if (!matchesScope(scope)) return;
    }
    for (const [index, p] of desired.entries()) {
      if (retained.has(String(index))) continue;
      if (!matchesScope(scope)) return;
      const identifier = await api.scheduleNotificationAsync({ content: { title: p.title, body: p.body, data: { bitlessManaged: { version: 1, userId: scope.userId, householdId: scope.householdId, family: p.family, occurrenceKey: p.occurrenceKey, reminderType: p.reminderType } } }, trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: p.date } });
      if (!matchesScope(scope)) { await api.cancelScheduledNotificationAsync(identifier); return; }
    }
  });
}
function promoPreferenceKey(userId: string): string {
  const bytes = encodeURIComponent(userId).replace(/%([0-9A-F]{2})|([^%])/g, (_match, hex: string | undefined, char: string | undefined) => hex ?? char!.charCodeAt(0).toString(16).padStart(2, '0'));
  return `bitless_promo_shield_reminders_v1.${bytes.toLowerCase()}`;
}
export async function loadPromoShieldRemindersEnabled(userId: string, store: KeyValueStore = secureStore): Promise<boolean> {
  return (await store.getItem(promoPreferenceKey(userId))) !== 'false';
}
export async function savePromoShieldRemindersEnabled(userId: string, enabled: boolean, store: KeyValueStore = secureStore): Promise<void> {
  await store.setItem(promoPreferenceKey(userId), String(enabled));
}
export type PromoShieldReminderToggleState = 'enabled' | 'opted_out' | 'os_denied' | 'transient_error';
export function resolvePromoShieldReminderState(params: { optedIn: boolean; permission: PermissionStatus; error?: boolean }): PromoShieldReminderToggleState {
  if (!params.optedIn) return 'opted_out';
  if (params.error || params.permission === 'unavailable' || params.permission === 'undetermined') return 'transient_error';
  return params.permission === 'denied' ? 'os_denied' : 'enabled';
}

type MilestoneInput = { id: string; title: string; status: string };
export type NotificationScope = { userId: string; householdId: string; generation: number };
export type ForegroundMilestone = { id: string; title: string; body: string };

/** A held milestone remains retryable until its scoped presentation commits. */
export function createScopedMilestoneController(deps: {
  activeScope: () => NotificationScope | null;
  /** Return true only after the foreground presentation has committed. */
  present: (milestone: ForegroundMilestone) => boolean;
  acknowledge: (scope: NotificationScope, id: string) => Promise<void>;
}) {
  const matches = (scope: NotificationScope) => {
    const active = deps.activeScope();
    return active?.userId === scope.userId && active.householdId === scope.householdId && active.generation === scope.generation;
  };
  return {
    hold(scope: NotificationScope, milestone: ForegroundMilestone) {
      const heldScope = { ...scope };
      let completed = false;
      let inFlight: Promise<boolean> | null = null;
      return (): Promise<boolean> => {
        if (completed) return Promise.resolve(true);
        if (inFlight) return inFlight;
        inFlight = (async () => {
          if (!matches(heldScope) || !deps.present(milestone) || !matches(heldScope)) return false;
          await deps.acknowledge(heldScope, milestone.id);
          completed = true;
          return true;
        })().finally(() => { inFlight = null; });
        return inFlight;
      };
    },
  };
}
export function buildMilestoneNotificationPayloads(milestones: readonly MilestoneInput[], alreadyNotifiedIds: readonly string[], enabled: boolean): { id: string; title: string; body: string }[] {
  if (!enabled) return [];
  const seen = new Set(alreadyNotifiedIds);
  return milestones.flatMap(milestone => {
    if (milestone.status !== 'completed' || seen.has(milestone.id)) return [];
    seen.add(milestone.id);
    return [{ id: milestone.id, title: 'Milestone reached', body: milestone.title }];
  });
}

/** Legacy caller cannot acknowledge a milestone without a foreground presentation. */
export function syncMilestoneNotifications(_milestones: readonly MilestoneInput[], alreadyNotifiedIds: readonly string[], _enabled: boolean): Promise<string[]> {
  return Promise.resolve([...alreadyNotifiedIds]);
}
