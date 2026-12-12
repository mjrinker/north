// Keeps the screen on while a habit timer is running (Screen Wake Lock API),
// unless turned off in Settings. The browser drops the lock whenever the page
// is hidden, so it's requested again on return.
import { get } from 'svelte/store';
import { timerStates, type AllTimers } from './timerStore';
import { appSettings } from './settings';

type Sentinel = { released: boolean; release(): Promise<void>; addEventListener(t: 'release', cb: () => void): void };

let started = false;

export function initTimerWakeLock(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } }).wakeLock;
  if (!wl) return; // not supported: nothing to do

  let sentinel: Sentinel | null = null;
  let pending = false;

  const anyRunning = (all: AllTimers) => Object.values(all).some(t => t.running && !t.paused);
  const wanted = () => get(appSettings).keepAwake !== false && anyRunning(get(timerStates));

  async function sync() {
    if (wanted() && document.visibilityState === 'visible') {
      if ((sentinel && !sentinel.released) || pending) return;
      pending = true;
      try {
        sentinel = await wl!.request('screen');
        sentinel.addEventListener('release', () => { sentinel = null; });
        // The timer may have stopped while we waited.
        if (!wanted()) void sync();
      } catch {
        // Refused (e.g. battery saver); try again on the next change.
      } finally {
        pending = false;
      }
    } else if (sentinel && !wanted()) {
      const s = sentinel;
      sentinel = null;
      await s.release().catch(() => {});
    }
  }

  timerStates.subscribe(() => void sync());
  appSettings.subscribe(() => void sync());
  document.addEventListener('visibilitychange', () => void sync());
}
