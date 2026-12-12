// Links that open a habit on the Today screen, e.g. from iOS Shortcuts:
//   /today?habit=<id or name>               opens the habit's sheet
//   /today?habit=<id or name>&timer=start   …and runs a timer action
// Timer actions: start, stop (stops and logs the time), pause, resume, reset
// (clears the timer and the day's time). They apply to timed habits only.
import type { Habit } from '../types';
import { fromGlobalId } from './globalId';

export const TIMER_ACTIONS = ['start', 'stop', 'pause', 'resume', 'reset'] as const;
export type TimerAction = (typeof TIMER_ACTIONS)[number];

export function parseTimerAction(v: string | null): TimerAction | null {
  const a = v?.trim().toLowerCase();
  return (TIMER_ACTIONS as readonly string[]).includes(a ?? '') ? (a as TimerAction) : null;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

// Matches by id (the app's own or the API's global ID) first, then by name
// (case- and spacing-insensitive).
export function findHabit(habits: Habit[], ref: string): Habit | null {
  const live = habits.filter(h => h.status !== 'deleted');
  const id = ref.trim();
  const global = fromGlobalId(id);
  const rawId = global?.type === 'Habit' ? global.id : id;
  const byId = live.find(h => h.id === rawId);
  if (byId) return byId;
  const name = norm(ref);
  return live.find(h => norm(h.title) === name) ?? null;
}
