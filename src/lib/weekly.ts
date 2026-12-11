// Weekly habits: "N times every K weeks". A cycle is K weeks long, starts on the
// habit's week-start day, and is met once N days in it met the standard.
//
// Storage: frequency 'weekly', daysPerWeek = N (times per cycle, default 1),
// interval = K (weeks per cycle, default 1). Older 'days_per_week' habits are
// read as weekly with K = 1 (their interval held N).
import type { Habit, HabitEntry } from '../types';
import { getLocalDateString, getWeekStart, parseLocalDate, toDateStr, weekStartFor } from './dates';

type WeeklyHabit = Pick<Habit, 'schedule' | 'createdAt'>;

export function isWeekly(habit: Pick<Habit, 'schedule'>): boolean {
  return habit.schedule.frequency === 'weekly' || habit.schedule.frequency === 'days_per_week';
}

export function weeklyGoal(habit: Pick<Habit, 'schedule'>): { times: number; weeks: number } {
  const s = habit.schedule;
  if (s.frequency === 'days_per_week') {
    return { times: clampInt(s.daysPerWeek ?? s.interval, 1, 7), weeks: 1 };
  }
  const weeks = clampInt(s.interval, 1, 52);
  return { times: clampInt(s.daysPerWeek, 1, 7 * weeks), weeks };
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
}

function addDays(date: string, n: number): string {
  const d = parseLocalDate(date);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

function daysBetween(a: string, b: string): number {
  return Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / 86_400_000);
}

function localDay(d: Date | string | undefined): string | null {
  if (!d) return null;
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? null : toDateStr(dt);
}

// Multi-week cycles are anchored to the week the habit started, so "every 2
// weeks" keeps the same rhythm instead of depending on the calendar.
function cycleAnchor(habit: WeeklyHabit): string {
  const start = localDay(habit.schedule.startDate) ?? localDay(habit.createdAt) ?? getLocalDateString();
  return toDateStr(getWeekStart(parseLocalDate(start), weekStartFor(habit)));
}

export function cycleStart(habit: WeeklyHabit, date: string): string {
  const weekStart = toDateStr(getWeekStart(parseLocalDate(date), weekStartFor(habit)));
  const { weeks } = weeklyGoal(habit);
  if (weeks === 1) return weekStart;
  const anchor = cycleAnchor(habit);
  const index = Math.floor(daysBetween(anchor, weekStart) / 7 / weeks);
  return addDays(anchor, index * weeks * 7);
}

export function cycleEnd(habit: WeeklyHabit, start: string): string {
  return addDays(start, weeklyGoal(habit).weeks * 7 - 1);
}

// Days in the cycle starting `start` that met the standard.
export function cycleCount(habit: WeeklyHabit, habitEntries: HabitEntry[], start: string): number {
  const end = cycleEnd(habit, start);
  return habitEntries.filter(e => e.standardMet && e.date >= start && e.date <= end).length;
}

export interface CycleProgress {
  start: string;
  end: string;
  count: number;
  times: number;
  weeks: number;
  met: boolean;
}

export function currentCycle(habit: WeeklyHabit, habitEntries: HabitEntry[], today = getLocalDateString()): CycleProgress {
  const start = cycleStart(habit, today);
  const { times, weeks } = weeklyGoal(habit);
  const count = cycleCount(habit, habitEntries, start);
  return { start, end: cycleEnd(habit, start), count, times, weeks, met: count >= times };
}

// Met cycles in a row, ending with the latest one. The current cycle only adds
// to the streak once met; while still open it doesn't break it.
export function weeklyStreak(habit: WeeklyHabit, habitEntries: HabitEntry[], today = getLocalDateString()): number {
  const { times, weeks } = weeklyGoal(habit);
  const firstEntry = habitEntries.reduce<string | null>((min, e) => (min == null || e.date < min ? e.date : min), null);
  if (!firstEntry) return 0;
  let start = cycleStart(habit, today);
  let streak = 0;
  if (cycleCount(habit, habitEntries, start) >= times) streak++;
  start = addDays(start, -weeks * 7);
  while (cycleEnd(habit, start) >= firstEntry && cycleCount(habit, habitEntries, start) >= times) {
    streak++;
    start = addDays(start, -weeks * 7);
  }
  return streak;
}

// Longest run of met cycles from the first logged day to now.
export function weeklyLongestStreak(habit: WeeklyHabit, habitEntries: HabitEntry[], today = getLocalDateString()): number {
  const { times, weeks } = weeklyGoal(habit);
  const firstEntry = habitEntries.reduce<string | null>((min, e) => (min == null || e.date < min ? e.date : min), null);
  if (!firstEntry) return 0;
  let longest = 0;
  let run = 0;
  const last = cycleStart(habit, today);
  for (let start = cycleStart(habit, firstEntry); start <= last; start = addDays(start, weeks * 7)) {
    if (cycleCount(habit, habitEntries, start) >= times) longest = Math.max(longest, ++run);
    else if (start !== last) run = 0;
  }
  return longest;
}

// Share of cycles met among those overlapping `window` from `from` onwards.
// Finished cycles count either way; the current one counts once it's met, and
// is the only thing scored (as partial progress) when nothing has finished yet.
export function weeklyRate(habit: WeeklyHabit, habitEntries: HabitEntry[], window: string[], from: string, today = getLocalDateString()): number {
  const days = window.filter(d => d >= from);
  if (days.length === 0) return 0;
  const { times, weeks } = weeklyGoal(habit);
  const current = cycleStart(habit, today);
  let met = 0;
  let total = 0;
  for (let start = cycleStart(habit, days[0]); start <= days[days.length - 1]; start = addDays(start, weeks * 7)) {
    const ok = cycleCount(habit, habitEntries, start) >= times;
    if (start >= current && !ok) continue;
    total++;
    if (ok) met++;
  }
  if (total === 0) return Math.min(1, cycleCount(habit, habitEntries, current) / times);
  return met / total;
}

export function cycleLabel(weeks: number): string {
  return weeks === 1 ? 'this week' : `these ${weeks} weeks`;
}
