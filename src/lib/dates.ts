export function getLocalDateString(date?: Date): string {
  const d = date ? new Date(date) : new Date();
  const now = date ?? new Date();
  const resetTime = getStoredResetTime();
  if (resetTime) {
    const [h, m] = resetTime.split(':').map(Number);
    const resetMinutes = h * 60 + m;
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    if (currentMinutes < resetMinutes) {
      d.setDate(d.getDate() - 1);
    }
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getStoredResetTime(): string | null {
  try {
    const raw = localStorage.getItem('appSettings');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.resetTime) return parsed.resetTime;
    }
  } catch {}
  return null;
}

// The app-wide "Week starts on" setting (0 = Sunday … 6 = Saturday; default Monday).
// Read straight from storage, like the reset time, so it works outside components.
export function getStartOfWeek(): number {
  try {
    const raw = localStorage.getItem('appSettings');
    if (raw) {
      const v = JSON.parse(raw).startOfWeek;
      if (Number.isInteger(v) && v >= 0 && v <= 6) return v;
    }
  } catch {}
  return 1;
}

// Weekly and days-per-week habits run on weekly cycles.
export function usesWeekStart(habit: { schedule: { frequency: string } }): boolean {
  return habit.schedule.frequency === 'weekly' || habit.schedule.frequency === 'days_per_week';
}

// A habit's own "Week starts on" override, else the app-wide setting.
export function weekStartFor(habit: { schedule: { startOfWeek?: number | null } }): number {
  const own = habit.schedule.startOfWeek;
  return own != null && own >= 0 && own <= 6 ? own : getStartOfWeek();
}

export function getWeekStart(d: Date, startOfWeek: number = getStartOfWeek()): Date {
  const date = new Date(d);
  const day = date.getDay();
  const diff = (day - startOfWeek + 7) % 7;
  date.setDate(date.getDate() - diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

// Plain local YYYY-MM-DD (no reset-time shift)
export function toDateStr(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isToday(date: string): boolean {
  return date === getLocalDateString();
}
