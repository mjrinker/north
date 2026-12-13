// Picks up a habit link queued with the queueAppLink mutation. iOS opens a
// home-screen web app (webapp://…) at its start page without the link's path
// or query, so a Shortcut queues the link first, then opens the app; this
// takes it when the app starts or comes to the front and opens it, exactly
// as /today?habit=…&timer=… would.
import { goto } from '$app/navigation';
import { gql, getToken } from './api';
import { isStandalone } from './appIcon';

let started = false;
let checking = false;
let counter = 0;

async function takeLink(): Promise<void> {
  if (checking || !getToken() || document.visibilityState !== 'visible') return;
  checking = true;
  try {
    const data = await gql<{ takeAppLink: { habit: string; timer: string | null } | null }>(
      'mutation { takeAppLink { habit timer } }',
    );
    const link = data?.takeAppLink;
    if (!link) return;
    const params = new URLSearchParams({ habit: link.habit });
    if (link.timer) params.set('timer', link.timer);
    // Makes each hand-off a new address, so the same link can run twice in a row.
    params.set('link', `${Date.now()}-${++counter}`);
    const target = `/today?${params}`;
    try {
      await goto(target);
    } catch {
      location.assign(target); // router not started yet on a cold launch
    }
  } catch (e) {
    console.warn('[appLink] could not check for a queued link', e);
  } finally {
    checking = false;
  }
}

export function initAppLinks(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  // Only the installed app is opened this way; browsers get the real link.
  if (!isStandalone()) return;
  void takeLink();
  document.addEventListener('visibilitychange', () => void takeLink());
}
