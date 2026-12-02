// Timezone-safe date helpers.
// The API sends local wall-clock values without a time zone ("2026-12-04" / "2026-12-04T10:00:00").
// Never pass these to `new Date(string)`: browsers treat "2026-12-04" as UTC midnight,
// which shows the previous day for users west of UTC. These helpers split the string instead.

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

export function parseParts(value: string): DateParts {
  const m = DATE_RE.exec(value);
  if (!m) throw new Error(`Invalid date value: ${value}`);
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4] ?? 0),
    minute: Number(m[5] ?? 0),
    second: Number(m[6] ?? 0),
  };
}

/** Local Date object for calendar arithmetic (weekday, adding days). */
export function toLocalDate(value: string): Date {
  const p = parseParts(value);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Date → "yyyy-MM-dd" (local). */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** "2026-12-04" + n days. */
export function addDays(isoDate: string, days: number): string {
  const d = toLocalDate(isoDate);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

/** Whole days from a to b ("yyyy-MM-dd"). */
export function daysBetween(a: string, b: string): number {
  const da = toLocalDate(a);
  const db = toLocalDate(b);
  return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) - Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
}

/** "2026-12-04T10:30:00" → { date: "2026-12-04", time: "10:30" } for form inputs. */
export function splitDateTime(value: string): { date: string; time: string } {
  const p = parseParts(value);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/** "10:30" (from <input type=time>) → "10:30:00" for the API. */
export function toApiTime(time: string): string {
  return /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : time;
}

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const p = parseParts(value);
  const d = new Date(p.year, p.month - 1, p.day);
  return d.getFullYear() === p.year && d.getMonth() === p.month - 1 && d.getDate() === p.day;
}
