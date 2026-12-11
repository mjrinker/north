// One-time cleanup when the per-habit "Week starts on" became an override of the
// app-wide setting. Before, every habit stored a start day (Monday unless changed),
// so a stored day can't tell "chosen" from "left at the default". Weekly habits
// whose day differs from the app setting keep it as an override; the rest have it
// removed so they follow the setting. Non-weekly habits never use it.
import { getAllHabits, saveHabit } from '../services/storage';
import { pushRecord } from '../services/sync';
import { habitsStore } from '../stores/habits';
import { getStartOfWeek, usesWeekStart } from './dates';

const DONE_KEY = 'north:week-start-overrides-v1';

export async function normalizeWeekStartOverrides(): Promise<void> {
  try {
    if (localStorage.getItem(DONE_KEY) === '1') return;
  } catch {
    return;
  }
  const appDefault = getStartOfWeek();
  const habits = await getAllHabits();
  let changed = 0;
  for (const h of habits) {
    const sow = h.schedule?.startOfWeek;
    if (sow == null) continue;
    if (usesWeekStart(h) && sow !== appDefault) continue;
    const { startOfWeek: _drop, ...schedule } = h.schedule;
    const updated = { ...h, schedule, updatedAt: new Date() };
    await saveHabit(updated);
    void pushRecord('habits', updated.id, updated);
    changed++;
  }
  if (changed) await habitsStore.refresh();
  try { localStorage.setItem(DONE_KEY, '1'); } catch {}
}
