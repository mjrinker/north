import type { Habit, HabitEntry, CompletionResult } from '../types';
import { getAllEntries, saveEntry, getEntry, clearAllEntries, getAllHabits } from './storage';
import { weekStartFor } from '../lib/dates';
import { isWeekly, weeklyStreak } from '../lib/weekly';
import { computeDailyStreak, computeBreakDailyStreak, computeBreakWeeklyStreak } from '../lib/streakUtils';
import { isStandardMet, isTargetMet, progressPercentage } from '../lib/thresholds';
import { entriesStore } from '../stores/entries';
import { pushRecord } from './sync';
import { webhooksFor, fireWebhook, fireShortcut } from './webhooks';

async function fireHabitWebhooks(habit: Habit, date: string, value: number, standardMet: boolean, targetMet: boolean): Promise<void> {
  const payload = {
    date,
    value,
    standard: habit.standard,
    target: habit.target ?? null,
    standardMet,
    targetMet,
    timestamp: new Date().toISOString(),
  };
  for (const event of webhooksFor(habit, value, standardMet, targetMet)) {
    fireWebhook(habit, event, payload);
    fireShortcut(habit, event, payload);
  }
}

export class HabitEngine {
  constructor(private habit: Habit) {}

  static calculateCompletion(habit: Habit, value: number): CompletionResult {
    const standardMet = isStandardMet(habit, value);
    const targetMet = isTargetMet(habit, value);
    const progress = progressPercentage(habit, value);
    return { standardMet, targetMet, progressPercentage: progress };
  }

  calculateCompletion(value: number): CompletionResult {
    return HabitEngine.calculateCompletion(this.habit, value);
  }

  static async logCompletion(habit: Habit, date: string, value: number, notes?: string, seen?: Set<string>): Promise<void> {
    if (seen?.has(habit.id)) return;
    (seen ??= new Set<string>()).add(habit.id);
    const existing = await getEntry(habit.id, date);
    const entry: HabitEntry = existing
      ? { ...existing, value, notes, updatedAt: new Date() }
      : {
          id: crypto.randomUUID(),
          habitId: habit.id,
          date,
          value,
          standardMet: false,
          targetMet: false,
          notes,
          updatedAt: new Date()
        };
    const completion = HabitEngine.calculateCompletion(habit, value);
    entry.standardMet = completion.standardMet;
    entry.targetMet = completion.targetMet;
    await saveEntry(entry);
    entriesStore.update(list => {
      const idx = list.findIndex(e => e.id === entry.id);
      if (idx >= 0) {
        const updated = [...list];
        updated[idx] = entry;
        return updated;
      }
      return [...list.filter(e => !(e.habitId === entry.habitId && e.date === entry.date)), entry];
    });
    await pushRecord('entries', entry.id, entry);
    void fireHabitWebhooks(habit, date, value, completion.standardMet, completion.targetMet);

    // Linked habits stay in lockstep: the same value is logged on every partner
    // for the same date. The `seen` set stops the two-way relationship from
    // recursing forever. Timer starts are NOT logged here, so starting a timer
    // on one habit never starts (or writes to) the others — only pressing "done"
    // or logging a value cascades.
    const linkedIds = habit.linkedHabitIds ?? [];
    if (linkedIds.length > 0) {
      const all = await getAllHabits();
      for (const id of linkedIds) {
        if (seen.has(id)) continue;
        const partner = all.find(h => h.id === id);
        if (partner) await HabitEngine.logCompletion(partner, date, value, undefined, seen);
      }
    }
  }

  async logCompletion(date: string, value: number, notes?: string): Promise<void> {
    return HabitEngine.logCompletion(this.habit, date, value, notes);
  }

  static async getStreak(habit: Habit): Promise<number> {
    const all = await getAllEntries();
    const habitEntries = all.filter(e => e.habitId === habit.id);

    // Break habits maintain their streak on unlogged days (absence is success);
    // the streak resets only when a logged day fails the standard.
    if (habit.metadata?.category === 'break') {
      if (isWeekly(habit)) {
        return computeBreakWeeklyStreak(habitEntries, weekStartFor(habit));
      }
      return computeBreakDailyStreak(habitEntries);
    }

    // Weekly habits count met cycles ("3 times a week" → weeks with 3 met days).
    if (isWeekly(habit)) return weeklyStreak(habit, habitEntries);
    return computeDailyStreak(habitEntries.filter(e => e.standardMet));
  }

  async getStreak(): Promise<number> {
    return HabitEngine.getStreak(this.habit);
  }

  static getNextOccurrence(habit: Habit): Date | null {
    const { schedule } = habit;
    const now = new Date();
    switch (schedule.frequency) {
      case 'daily':
        return new Date(now.setDate(now.getDate() + schedule.interval));
      case 'days_per_week':
      case 'weekly':
        return new Date(now.setDate(now.getDate() + 7 * schedule.interval));
      case 'monthly': {
        const d = new Date(now);
        d.setMonth(d.getMonth() + schedule.interval);
        return d;
      }
      case 'custom':
        return null;
      default:
        return null;
    }
  }
}
