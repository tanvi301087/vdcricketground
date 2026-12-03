// Display formatting: a port of Helpers/Fmt.cs. Output must match the original Razor pages exactly.
import type { Booking, BookingStatus } from '../types/api';
import { parseParts, toLocalDate } from './dates';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');

// en-IN grouping: 1,00,000.00
const moneyFormat = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹ 1,50,000.00 (negative: -₹ 5,000.00) */
export function money(value: number): string {
  return (value < 0 ? '-₹ ' : '₹ ') + moneyFormat.format(Math.abs(value));
}

/** Badge colour for a payment status (Unpaid / Partially Paid / Paid). */
export function paymentBadgeClass(status: string): string {
  if (status === 'Paid') return 'badge bg-success';
  if (status === 'Partially Paid' || status === 'PartiallyPaid') return 'badge bg-warning text-dark';
  return 'badge bg-danger';
}

/** 04 Dec 2026 */
export function date(value: string): string {
  const p = parseParts(value);
  return `${pad(p.day)} ${MONTHS_SHORT[p.month - 1]} ${p.year}`;
}

/** 02:00 PM (12-hour, zero-padded, like C# "hh:mm tt") */
function clock(hour: number, minute: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${pad(h12)}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** 04 Dec 2026, 10:00 AM */
export function dateTimeText(value: string): string {
  const p = parseParts(value);
  return `${date(value)}, ${clock(p.hour, p.minute)}`;
}

/** Time part of a date-time ("2026-12-04T14:00:00") or a time ("14:00[:00]") → "02:00 PM". */
export function time(value: string): string {
  const t = value.includes('T') ? value.split('T')[1] : value;
  const [h, m] = t.split(':').map(Number);
  return clock(h, m);
}

/** 10:00 AM - 02:00 PM */
export function timeRange(start: string, end: string): string {
  return `${time(start)} - ${time(end)}`;
}

/** "04 Dec 2026" for a one-day event, "04 Dec - 06 Dec 2026" for a multi-day event. */
export function eventDates(b: Booking): string {
  if (!b.isMultiDay) return date(b.startDate);
  const s = parseParts(b.startDate);
  const e = parseParts(b.endDate);
  const start = s.year === e.year ? `${pad(s.day)} ${MONTHS_SHORT[s.month - 1]}` : date(b.startDate);
  return `${start} - ${date(b.endDate)}`;
}

/** "10:00 AM - 02:00 PM", or for a multi-day event "10:00 AM → 02:00 PM (3 days)". */
export function eventTimes(b: Booking): string {
  return b.isMultiDay
    ? `${time(b.startDateTime)} → ${time(b.endDateTime)} (${b.numberOfDays} days)`
    : timeRange(b.startDateTime, b.endDateTime);
}

/** "04 Dec 2026, 10:00 AM → 06 Dec 2026, 02:00 PM" or "04 Dec 2026, 10:00 AM - 02:00 PM". */
export function eventPeriod(b: Booking): string {
  return b.isMultiDay
    ? `${dateTimeText(b.startDateTime)} → ${dateTimeText(b.endDateTime)}`
    : `${date(b.startDate)}, ${timeRange(b.startDateTime, b.endDateTime)}`;
}

/** "Fri, 04 Dec 2026, 10:00 AM" (booking details page). */
export function dayDateTime(value: string): string {
  const p = parseParts(value);
  return `${DAYS_SHORT[toLocalDate(value).getDay()]}, ${date(value)}, ${clock(p.hour, p.minute)}`;
}

/** "Tuesday, 01 Dec 2026" (top bar). */
export function longDate(value: string): string {
  return `${DAYS_LONG[toLocalDate(value).getDay()]}, ${date(value)}`;
}

/** "Friday, 04 December 2026" (calendar day popup). */
export function longDateFullMonth(value: string): string {
  const p = parseParts(value);
  return `${DAYS_LONG[toLocalDate(value).getDay()]}, ${pad(p.day)} ${MONTHS_LONG[p.month - 1]} ${p.year}`;
}

/** "Dec" / "04" for the dashboard date chip. */
export function monthShort(value: string): string {
  return MONTHS_SHORT[parseParts(value).month - 1];
}
export function dayOfMonth(value: string): string {
  return pad(parseParts(value).day);
}

export function statusBadgeClass(status: BookingStatus): string {
  switch (status) {
    case 'Confirmed':
      return 'badge text-bg-primary';
    case 'Pending':
      return 'badge text-bg-warning';
    case 'Completed':
      return 'badge text-bg-success';
    case 'Cancelled':
      return 'badge text-bg-secondary';
    default:
      return 'badge text-bg-light';
  }
}

export function plural(count: number, one: string, many = one + 's'): string {
  return `${count} ${count === 1 ? one : many}`;
}
