// @ts-check
/**
 * Dates and times, the same way the .NET version handled them (docs/MONGODB_MIGRATION_DESIGN.md, D4):
 * every stored date is the wall-clock time in India, written into MongoDB as if it were UTC
 * (10:00 is stored as 10:00Z). In this code a "wall-clock date" is a JS Date whose UTC fields hold that
 * clock time, so always use getUTC… / setUTC… on it.
 */

/** India has no daylight saving: always UTC+05:30. Override with APP_UTC_OFFSET_MINUTES if ever needed. */
const OFFSET_MINUTES = Number(process.env.APP_UTC_OFFSET_MINUTES ?? 330);
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Current wall-clock time in India. */
export const now = () => new Date(Date.now() + OFFSET_MINUTES * 60_000);
/** Today at 00:00 (wall clock). */
export const today = () => dateOnly(now());
/** The date part (00:00) of a wall-clock date. */
export const dateOnly = (/** @type {Date} */ d) => new Date(Math.floor(d.getTime() / DAY_MS) * DAY_MS);
export const addDays = (/** @type {Date} */ d, /** @type {number} */ n) => new Date(d.getTime() + n * DAY_MS);
export const addMs = (/** @type {Date} */ d, /** @type {number} */ ms) => new Date(d.getTime() + ms);
/** Like .NET AddMonths: the day is clamped to the last day of the target month. */
export function addMonths(/** @type {Date} */ d, /** @type {number} */ n) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const target = new Date(Date.UTC(y, m, 1));
  const last = daysInMonth(target.getUTCFullYear(), target.getUTCMonth() + 1);
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), last),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}
export const ymd = (/** @type {number} */ y, /** @type {number} */ m, /** @type {number} */ day) => utc(y, m - 1, day);
export const daysInMonth = (/** @type {number} */ y, /** @type {number} */ m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Milliseconds since midnight (the "time of day"). */
export const timeOfDay = (/** @type {Date} */ d) => d.getTime() - dateOnly(d).getTime();
/** Whole days between two dates' date parts. */
export const daysBetween = (/** @type {Date} */ a, /** @type {Date} */ b) => Math.round((dateOnly(b).getTime() - dateOnly(a).getTime()) / DAY_MS);

const pad = (/** @type {number} */ n, w = 2) => String(n).padStart(w, '0');

/** Date.UTC, but years 0–99 stay as they are (Date.UTC would read 1 as 1901). */
function utc(/** @type {number} */ y, /** @type {number} */ m0, d = 1, h = 0, mi = 0, s = 0, ms = 0) {
  const date = new Date(Date.UTC(2000, m0, d, h, mi, s, ms));
  date.setUTCFullYear(y, m0, d);
  return date;
}

/** JSON form used by the API: "2027-01-10T07:57:00" (no time zone), milliseconds only when present, like .NET. */
export function toJson(/** @type {Date | null | undefined} */ d) {
  if (!d) return null;
  const base = d.toISOString().slice(0, 19);
  const ms = d.getUTCMilliseconds();
  return ms ? `${base}.${pad(ms, 3).replace(/0+$/, '')}` : base;
}
/** "2027-01-10" */
export const toDateJson = (/** @type {Date} */ d) => d.toISOString().slice(0, 10);

/**
 * Reads a date or date-time sent by the browser ("2026-12-10", "2026-12-10T19:30", "2026-12-10T19:30:00")
 * as a wall-clock date. Returns null when it isn't a valid date.
 */
export function parseDate(/** @type {unknown} */ value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h = '0', mi = '0', s = '0', f = '0'] = m.slice(1);
  const ms = Math.floor(Number((f + '000').slice(0, 3)));
  const date = utc(+y, +mo - 1, +d, +h, +mi, +s, ms);
  return date.getUTCMonth() === +mo - 1 && date.getUTCDate() === +d && +h < 24 && +mi < 60 && +s < 60 ? date : null;
}

/** Reads a time of day ("10:00", "10:00:00", "1.00:00:00" not allowed) as milliseconds, or null. */
export function parseTime(/** @type {unknown} */ value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(value.trim());
  if (!m) return null;
  const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  return h < 24 && mi < 60 && s < 60 ? ((h * 60 + mi) * 60 + s) * 1000 : null;
}

// ---------------- Text formatting (Helpers/Fmt.cs) ----------------

/** "10 Dec 2026" */
export const fmtDate = (/** @type {Date} */ d) => `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
/** "07:42 PM" from a time of day in ms */
export function fmtTime(/** @type {number} */ t) {
  const h = Math.floor(t / 3_600_000) % 24;
  const mi = Math.floor(t / 60_000) % 60;
  return `${pad(h % 12 === 0 ? 12 : h % 12)}:${pad(mi)} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "07:00 PM - 11:00 PM" */
export const fmtTimeRange = (/** @type {number} */ a, /** @type {number} */ b) => `${fmtTime(a)} - ${fmtTime(b)}`;
/** "10 Dec 2026, 07:42 PM" */
export const fmtDateTime = (/** @type {Date} */ d) => `${fmtDate(d)}, ${fmtTime(timeOfDay(d))}`;
/** Compact time for calendar cells: "10 AM" or "6:30 PM". */
export function fmtShortTime(/** @type {number} */ t) {
  const h = Math.floor(t / 3_600_000) % 24;
  const mi = Math.floor(t / 60_000) % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mi ? ':' + pad(mi) : ''} ${h < 12 ? 'AM' : 'PM'}`;
}
/** "December 2026" */
export const fmtMonthTitle = (/** @type {number} */ y, /** @type {number} */ m) => `${MONTHS_LONG[m - 1]} ${y}`;
export const monthAbbrev = (/** @type {number} */ m) => MONTHS[m - 1];
