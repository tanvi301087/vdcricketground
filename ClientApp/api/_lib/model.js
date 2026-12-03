// @ts-check
import { Decimal128 } from 'mongodb';
import { addDays, dateOnly, daysBetween, fmtDate, fmtDateTime, fmtShortTime, fmtTime, fmtTimeRange, timeOfDay, toDateJson, toJson } from './dates.js';

/**
 * Money is exact: amounts are handled as whole paise (integers) and stored as Decimal128,
 * like decimal(18,2) in SQL Server (design D6).
 */
export const toPaise = (/** @type {unknown} */ v) => {
  if (v == null) return 0;
  const text = typeof v === 'object' ? String(v) : String(v);   // Decimal128 → "300000.00"
  const [whole, frac = ''] = text.split('.');
  const sign = whole.startsWith('-') ? -1 : 1;
  return sign * (Math.abs(Number(whole)) * 100 + Number((frac + '00').slice(0, 2)) + (Number(frac[2] ?? 0) >= 5 ? 1 : 0));
};
export const toRupees = (/** @type {number} */ paise) => paise / 100;
export const toDecimal128 = (/** @type {number} */ paise) => Decimal128.fromString((paise / 100).toFixed(2));

export const STATUSES = /** @type {const} */ (['Pending', 'Confirmed', 'Completed', 'Cancelled']);
export const MAX_EVENT_DAYS = 31;

/** Ground types (stored value → text shown). Required on every booking. */
export const GROUND_TYPES = /** @type {Record<string, string>} */ ({ FullGround: 'Full Ground', SmallGround: 'Small Ground', Both: 'Both' });
/** How money was paid or received. */
export const PAYMENT_MODES = /** @type {Record<string, string>} */ ({ Cash: 'Cash', Online: 'Online', BankTransfer: 'Bank Transfer', Other: 'Other' });
/** Booking payment status, from what has been received (docs/FINANCE_DESIGN.md §3). */
export const PAYMENT_STATUS = /** @type {Record<string, string>} */ ({ Unpaid: 'Unpaid', PartiallyPaid: 'Partially Paid', Paid: 'Paid' });
export function paymentStatusOf(/** @type {number} */ totalPaise, /** @type {number} */ receivedPaise) {
  if (receivedPaise <= 0) return 'Unpaid';
  return receivedPaise >= totalPaise ? 'Paid' : 'PartiallyPaid';
}

/** Reads a key of one of the lists above, accepting the stored value or the text in any letter case. */
export function pickKey(/** @type {Record<string, string>} */ list, /** @type {unknown} */ value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const v = value.trim().toLowerCase().replaceAll(' ', '');
  return Object.keys(list).find((k) => k.toLowerCase() === v || list[k].toLowerCase().replaceAll(' ', '') === v);
}

/**
 * @typedef {{ _id: number, fullName: string, username: string, email: string, passwordHash: string, isActive: boolean,
 *   createdDate: Date, lastLoginDate?: Date }} AdminDoc
 * @typedef {{ _id: number, customerName: string, mobileNumber: string, email?: string, address?: string,
 *   city?: string, createdDate: Date, modifiedDate?: Date, rowVersion: number }} CustomerDoc
 * @typedef {{ _id: number, bookingNumber: string, customerId: number, eventName: string, startDateTime: Date,
 *   endDateTime: Date, totalAmount: any, advanceAmount: any, remainingAmount: any, status: string, notes?: string,
 *   groundType?: string, paymentStatus?: string, createdDate: Date, modifiedDate?: Date, modifiedBy?: string,
 *   customer?: CustomerDoc | null, receivedBy?: string[] }} BookingDoc
 * @typedef {{ _id: number, receiptNumber: string, bookingId: number, customerId: number, kind: 'Advance' | 'Collection' | 'Refund',
 *   paymentDate: Date, amount: any, paymentMode: string, referenceNumber?: string, receivedBy: string, notes?: string,
 *   requestId: string, isVoided?: boolean, voidedReason?: string, voidedAt?: Date, voidedBy?: string,
 *   createdDate: Date, createdBy: string, modifiedDate?: Date, modifiedBy?: string }} PaymentDoc
 */

// ---------------- Values derived from a booking (Models/Booking.cs) ----------------

export const startDate = (/** @type {BookingDoc} */ b) => dateOnly(b.startDateTime);
/** Last calendar day the event occupies (an event ending exactly at midnight ends the day before). */
export const endDate = (/** @type {BookingDoc} */ b) =>
  timeOfDay(b.endDateTime) === 0 && b.endDateTime > b.startDateTime ? addDays(dateOnly(b.endDateTime), -1) : dateOnly(b.endDateTime);
export const isMultiDay = (/** @type {BookingDoc} */ b) => endDate(b) > startDate(b);
export const numberOfDays = (/** @type {BookingDoc} */ b) => daysBetween(startDate(b), endDate(b)) + 1;
export const startTime = (/** @type {BookingDoc} */ b) => timeOfDay(b.startDateTime);
export const endTime = (/** @type {BookingDoc} */ b) => timeOfDay(b.endDateTime);

/** "04 Dec 2026, 10:00 AM → 06 Dec 2026, 02:00 PM" or "04 Dec 2026, 10:00 AM - 02:00 PM" */
export const eventPeriod = (/** @type {BookingDoc} */ b) => isMultiDay(b)
  ? `${fmtDateTime(b.startDateTime)} → ${fmtDateTime(b.endDateTime)}`
  : `${fmtDate(startDate(b))}, ${fmtTimeRange(startTime(b), endTime(b))}`;

/** The part of an event on one day: "10 AM–2 PM", "From 10 AM", "Until 2 PM" or "All day". */
export function slotForDay(/** @type {BookingDoc} */ b, /** @type {Date} */ day, compact = true) {
  const t = compact ? fmtShortTime : fmtTime;
  const starts = startDate(b).getTime() === dateOnly(day).getTime();
  const ends = endDate(b).getTime() === dateOnly(day).getTime();
  const endText = endTime(b) === 0 ? 'midnight' : t(endTime(b));
  if (starts && ends) return `${t(startTime(b))}–${endText}`;
  if (starts) return `From ${t(startTime(b))}`;
  if (ends) return `Until ${endText}`;
  return 'All day';
}

/** Payment status text: Unpaid / Partially Paid / Paid. */
export const paymentStatus = (/** @type {number} */ total, /** @type {number} */ advance) => PAYMENT_STATUS[paymentStatusOf(total, advance)];

export const paymentDto = (/** @type {PaymentDoc} */ p) => ({
  id: p._id, receiptNumber: p.receiptNumber, bookingId: p.bookingId, customerId: p.customerId, kind: p.kind,
  paymentDate: toDateJson(p.paymentDate), amount: toRupees(toPaise(p.amount)),
  paymentMode: p.paymentMode, paymentModeText: PAYMENT_MODES[p.paymentMode] ?? p.paymentMode,
  referenceNumber: p.referenceNumber ?? null, receivedBy: p.receivedBy, notes: p.notes ?? null,
  isVoided: !!p.isVoided, voidedReason: p.voidedReason ?? null, voidedAt: toJson(p.voidedAt), voidedBy: p.voidedBy ?? null,
  createdDate: toJson(p.createdDate), createdBy: p.createdBy, modifiedDate: toJson(p.modifiedDate), modifiedBy: p.modifiedBy ?? null,
});

// ---------------- API response shapes (Api/ApiDtos.cs, Api/ApiMapper.cs) ----------------

export const customerDto = (/** @type {CustomerDoc} */ c) => ({
  id: c._id, customerName: c.customerName, mobileNumber: c.mobileNumber,
  email: c.email ?? null, address: c.address ?? null, city: c.city ?? null,
  createdDate: toJson(c.createdDate), modifiedDate: toJson(c.modifiedDate),
});

export function bookingDto(/** @type {BookingDoc} */ b, /** @type {CustomerDoc | null | undefined} */ customer = undefined) {
  const cust = customer ?? b.customer;
  const total = toPaise(b.totalAmount);
  const advance = toPaise(b.advanceAmount);
  return {
    id: b._id, bookingNumber: b.bookingNumber,
    customerId: b.customerId, customerName: cust?.customerName ?? '', mobileNumber: cust?.mobileNumber ?? '', customerEmail: cust?.email ?? null,
    eventName: b.eventName,
    startDateTime: toJson(b.startDateTime), endDateTime: toJson(b.endDateTime),
    startDate: toDateJson(startDate(b)), endDate: toDateJson(endDate(b)), isMultiDay: isMultiDay(b), numberOfDays: numberOfDays(b),
    totalAmount: toRupees(total), advanceAmount: toRupees(advance), remainingAmount: toRupees(toPaise(b.remainingAmount)),
    // advanceAmount = everything received so far (sum of the booking's payments); kept under its old name.
    receivedAmount: toRupees(advance),
    paymentStatus: paymentStatus(total, advance),
    groundType: b.groundType ?? 'FullGround', groundTypeText: GROUND_TYPES[b.groundType ?? 'FullGround'] ?? b.groundType,
    receivedBy: b.receivedBy?.join(', ') ?? null,
    status: b.status, notes: b.notes ?? null, createdDate: toJson(b.createdDate), modifiedDate: toJson(b.modifiedDate),
  };
}
export const bookingDtos = (/** @type {BookingDoc[]} */ list) => list.map((b) => bookingDto(b));

/** Paged list: { items, pageIndex, totalPages, totalCount, firstItem, lastItem }. */
export function paged(/** @type {unknown[]} */ items, /** @type {number} */ count, /** @type {number} */ page, /** @type {number} */ size) {
  return {
    items, pageIndex: page, totalPages: Math.max(1, Math.ceil(count / size)), totalCount: count,
    firstItem: count === 0 ? 0 : (page - 1) * size + 1, lastItem: Math.min(page * size, count),
  };
}
export const clampPage = (/** @type {number} */ page, /** @type {number} */ count, /** @type {number} */ size) =>
  Math.min(Math.max(1, page || 1), Math.max(1, Math.ceil(count / size)));
