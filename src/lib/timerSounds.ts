// Plays a duration habit's timer sounds as its running timer crosses each point:
// x seconds before the standard, the standard, x seconds before the target,
// the target. One watcher for the whole app (the habit row and the log sheet
// can both show a timer, and must not each play the sound).
import { get, derived } from 'svelte/store';
import type { Habit, TimerSounds } from '../types';
import { timerStates, type AllTimers } from './timerStore';
import { habitsStore } from '../stores/habits';
import { playSound, stopSound, installAudioUnlock, audioReady } from './sounds';

type SoundEvent = { key: keyof TimerSounds; at: number; sound: string };

// Crossing points for a habit, in the order they'd be reached on a build habit.
export function soundEvents(habit: Pick<Habit, 'standard' | 'target' | 'metadata'>): SoundEvent[] {
  const s = habit.metadata?.timerSounds;
  if (!s) return [];
  const events: SoundEvent[] = [];
  const add = (key: keyof TimerSounds, at: number | undefined, sound: string | undefined) => {
    if (sound && at != null && Number.isFinite(at) && at > 0) events.push({ key, at, sound });
  };
  add('beforeStandard', s.beforeStandard ? habit.standard - s.beforeStandard.seconds : undefined, s.beforeStandard?.sound);
  add('standard', habit.standard, s.standard);
  if (habit.target != null) {
    add('beforeTarget', s.beforeTarget ? habit.target - s.beforeTarget.seconds : undefined, s.beforeTarget?.sound);
    add('target', habit.target, s.target);
  }
  return events;
}

// Points crossed long ago (the page was asleep in the background) are skipped
// rather than played late.
const STALE_SECONDS = 5;

// The events whose point lies in (prev, cur]: the one to play is the last.
export function crossed(events: SoundEvent[], prev: number, cur: number): SoundEvent[] {
  return events.filter(e => prev < e.at && e.at <= cur && cur - e.at <= STALE_SECONDS).sort((a, b) => a.at - b.at);
}

let started = false;

export function initTimerSounds(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  installAudioUnlock();

  // Last elapsed seconds seen per running timer. A timer seen for the first
  // time (just started, resumed, or already running when the app opened)
  // only sets its baseline, so nothing already passed plays.
  const last = new Map<string, number>();
  let interval: ReturnType<typeof setInterval> | null = null;

  function check() {
    const timers: AllTimers = get(timerStates);
    const habits = get(habitsStore);
    const now = Date.now();
    let anyRunning = false;
    for (const [id, t] of Object.entries(timers)) {
      if (!t.running || t.paused || !t.startedAt) {
        // Paused: whatever this timer was playing stops with it.
        if (last.delete(id)) stopSound();
        continue;
      }
      anyRunning = true;
      const elapsed = t.pausedElapsed + (now - t.startedAt) / 1000;
      const prev = last.get(id);
      last.set(id, elapsed);
      if (prev === undefined || elapsed < prev) continue;
      const habit = habits.find(h => h.id === id);
      if (!habit || habit.type !== 'duration') continue;
      const hits = crossed(soundEvents(habit), prev, elapsed);
      if (hits.length) {
        const hit = hits[hits.length - 1];
        // When the point was actually reached, so a sound that can't start
        // promptly (app in the background) is dropped instead of played late.
        const dueAt = t.startedAt + (hit.at - t.pausedElapsed) * 1000;
        void playSound(hit.sound, { dueAt });
      }
    }
    // Stopped or reset: cut off its sound too.
    for (const id of [...last.keys()]) {
      if (!timers[id]) {
        last.delete(id);
        stopSound();
      }
    }
    if (!anyRunning && interval) {
      clearInterval(interval);
      interval = null;
    }
  }

  timerStates.subscribe(all => {
    if (!interval && Object.values(all).some(t => t.running && !t.paused)) {
      check();
      interval = setInterval(check, 250);
    }
  });
}

// True while a running timer still has a sound to play but the browser hasn't
// allowed sound yet (it was started without a tap, e.g. from a Shortcut).
export const soundsBlocked = derived([timerStates, habitsStore, audioReady], ([timers, habits, ready]) => {
  if (ready) return false;
  return Object.entries(timers).some(([id, t]) => {
    if (!t.running || t.paused) return false;
    const habit = habits.find(h => h.id === id);
    return !!habit && habit.type === 'duration' && soundEvents(habit).length > 0;
  });
});
