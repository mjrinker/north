// Background notifications for timer sounds. The app plays a habit's timer
// sounds itself only while it's open; with notifications on, a running timer
// also schedules its upcoming sound points with the API, which pushes them to
// this device at the right moment even when the app is closed or the phone
// is locked. Pausing, stopping or resetting the timer cancels them.
import { get, writable } from 'svelte/store';
import { gql, getToken } from './api';
import { isIOS, isStandalone } from './appIcon';
import { formatHms } from './duration';
import { timerStates, type AllTimers } from './timerStore';
import { soundEvents } from './timerSounds';
import { habitsStore } from '../stores/habits';
import type { Habit, TimerSounds } from '../types';

const ENDPOINT_KEY = 'north:push-endpoint';
const SENT_KEY = 'north:timer-push-sent';

export type PushStatus = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';

function supported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function savedEndpoint(): string | null {
  try {
    return localStorage.getItem(ENDPOINT_KEY);
  } catch {
    return null;
  }
}

function currentStatus(): PushStatus {
  if (typeof window === 'undefined') return 'unsupported';
  // iOS only offers web push to apps added to the home screen.
  if (isIOS() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && savedEndpoint() ? 'on' : 'off';
}

export const pushStatus = writable<PushStatus>(currentStatus());

function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing) return existing;
  // SvelteKit registers /service-worker.js on load; this covers the moment
  // before it has, and dev setups where it doesn't.
  return navigator.serviceWorker.register('/service-worker.js', {
    type: import.meta.env.DEV ? 'module' : 'classic',
  });
}

async function vapidKey(): Promise<string> {
  const data = await gql<{ pushConfig: { vapidPublicKey: string | null } }>('query { pushConfig { vapidPublicKey } }');
  const key = data?.pushConfig?.vapidPublicKey;
  if (!key) throw new Error('Notifications aren’t set up on the server yet.');
  return key;
}

async function saveSubscription(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  if (!json.keys?.p256dh || !json.keys?.auth) throw new Error('This browser returned an incomplete push subscription.');
  await gql(
    `mutation ($input: PushSubscriptionInput!) { savePushSubscription(input: $input) }`,
    { input: { endpoint: sub.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, userAgent: navigator.userAgent } },
  );
  localStorage.setItem(ENDPOINT_KEY, sub.endpoint);
}

async function subscribe(): Promise<PushSubscription> {
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const key = await vapidKey();
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    // A subscription made with a different server key can't receive our pushes.
    const current = existing.options.applicationServerKey;
    const same = current && btoa(String.fromCharCode(...new Uint8Array(current))) === btoa(String.fromCharCode(...urlBase64ToBytes(key)));
    if (same) return existing;
    await existing.unsubscribe();
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) });
}

// Must be called from a tap/click: browsers only show the permission prompt then.
export async function enablePush(): Promise<void> {
  const status = currentStatus();
  if (status === 'needs-install') throw new Error('Add North to your Home Screen first, then turn this on from there.');
  if (status === 'unsupported') throw new Error('This browser doesn’t support notifications.');
  if (!getToken()) throw new Error('Sign in to turn on notifications.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    pushStatus.set(currentStatus());
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for North. Allow them in your browser or system settings.'
      : 'Notifications weren’t allowed.');
  }
  const sub = await subscribe();
  await saveSubscription(sub);
  forgetSent();
  pushStatus.set('on');
  scheduleSync();
}

export async function disablePush(): Promise<void> {
  const endpoint = savedEndpoint();
  try {
    localStorage.removeItem(ENDPOINT_KEY);
  } catch {}
  forgetSent();
  pushStatus.set(currentStatus());
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    await sub?.unsubscribe();
  } catch {}
  if (endpoint && getToken()) {
    await gql(`mutation ($endpoint: String!) { deletePushSubscription(endpoint: $endpoint) }`, { endpoint }).catch(() => {});
  }
}

// ---- Scheduling ------------------------------------------------------------

export interface TimerAlert {
  fireAt: number; // ms since epoch
  title: string;
  body: string;
}

function spoken(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return formatHms(seconds);
}

function alertBody(habit: Pick<Habit, 'metadata'>, key: keyof TimerSounds, at: number): string {
  const isBreak = habit.metadata?.category === 'break';
  const s = habit.metadata?.timerSounds;
  switch (key) {
    case 'standard':
      return isBreak ? `Limit reached (${formatHms(at)})` : `Standard reached (${formatHms(at)})`;
    case 'target':
      return isBreak ? `Target time reached (${formatHms(at)})` : `Target reached (${formatHms(at)})`;
    case 'beforeStandard':
      return `${spoken(s?.beforeStandard?.seconds ?? 0)} until your ${isBreak ? 'limit' : 'standard'}`;
    case 'beforeTarget':
      return `${spoken(s?.beforeTarget?.seconds ?? 0)} until your target${isBreak ? ' time' : ''}`;
  }
}

// The alerts a running timer has yet to reach, at absolute times. Derived
// from startedAt, so it's the same on every check until the timer changes.
export function timerAlerts(
  habit: Pick<Habit, 'title' | 'standard' | 'target' | 'metadata'>,
  timer: { running: boolean; paused: boolean; pausedElapsed: number; startedAt: number },
  now: number,
): TimerAlert[] {
  if (!timer.running || timer.paused || !timer.startedAt) return [];
  return soundEvents(habit)
    .map(e => ({ fireAt: Math.round(timer.startedAt + (e.at - timer.pausedElapsed) * 1000), title: habit.title, body: alertBody(habit, e.key, e.at) }))
    .filter(a => a.fireAt > now + 1000)
    .sort((a, b) => a.fireAt - b.fireAt);
}

function loadSent(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) || '{}');
  } catch {
    return {};
  }
}

function storeSent(sent: Record<string, string>): void {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(sent));
  } catch {}
}

function forgetSent(): void {
  try {
    localStorage.removeItem(SENT_KEY);
  } catch {}
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncing = false;
let again = false;

// Throttled, not debounced: a running timer updates its state every tick,
// which would keep pushing a debounce back forever.
function scheduleSync(): void {
  if (syncTimer) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncAlerts();
  }, 300);
}

// Brings the server's pending alerts in line with the running timers. Only
// habits whose alerts changed since the last successful call are sent.
async function syncAlerts(): Promise<void> {
  if (syncing) {
    again = true;
    return;
  }
  const endpoint = savedEndpoint();
  if (!endpoint || !getToken() || currentStatus() !== 'on') return;
  syncing = true;
  try {
    const timers: AllTimers = get(timerStates);
    const habits = get(habitsStore);
    const sent = loadSent();
    const now = Date.now();
    const ids = new Set([...Object.keys(timers), ...Object.keys(sent)]);
    for (const id of ids) {
      const habit = habits.find(h => h.id === id);
      const timer = timers[id];
      const alerts = habit && timer && habit.type === 'duration' ? timerAlerts(habit, timer, now) : [];
      const signature = alerts.length ? JSON.stringify(alerts) : '';
      if ((sent[id] ?? '') === signature) continue;
      try {
        if (alerts.length) {
          const at = Date.now();
          await gql(
            `mutation ($habitId: ID!, $endpoint: String!, $alerts: [TimerAlertInput!]!) {
              scheduleTimerAlerts(habitId: $habitId, endpoint: $endpoint, alerts: $alerts)
            }`,
            {
              habitId: id,
              endpoint,
              alerts: alerts.map(a => ({
                delaySeconds: Math.max(0, (a.fireAt - at) / 1000),
                title: a.title,
                body: a.body,
                tag: `timer-${id}`,
                url: `/today?habit=${encodeURIComponent(id)}`,
              })),
            },
          );
          sent[id] = signature;
        } else {
          await gql(`mutation ($habitId: ID!) { cancelTimerAlerts(habitId: $habitId) }`, { habitId: id });
          delete sent[id];
        }
        storeSent(sent);
      } catch (e) {
        // Left unrecorded, so the next timer change (or app launch) retries.
        console.warn('[push] could not update timer alerts', e);
        if (/subscription not found/i.test((e as Error).message)) void refreshSubscription(true);
      }
    }
  } finally {
    syncing = false;
    if (again) {
      again = false;
      scheduleSync();
    }
  }
}

// Re-registers this device's subscription (browsers occasionally rotate it).
async function refreshSubscription(force = false): Promise<void> {
  if (!getToken() || currentStatus() !== 'on') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    let sub = await reg?.pushManager.getSubscription();
    if (!sub) sub = await subscribe();
    if (force || sub.endpoint !== savedEndpoint()) {
      await saveSubscription(sub);
      forgetSent();
      scheduleSync();
    }
  } catch (e) {
    console.warn('[push] could not refresh subscription', e);
  }
}

let started = false;

export function initTimerPush(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  pushStatus.set(currentStatus());
  void refreshSubscription();
  timerStates.subscribe(() => scheduleSync());
  habitsStore.subscribe(() => scheduleSync());
  // Permission can be revoked in system settings while the app is closed.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pushStatus.set(currentStatus());
  });
}
