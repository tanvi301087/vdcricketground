// @ts-check
/**
 * Booking payments (docs/FINANCE_DESIGN.md §2.2, §3). Every amount received or refunded is its own record and is
 * never overwritten: editing keeps an audit entry, deleting means voiding. After every change the booking's
 * received amount (advanceAmount), pending amount (remainingAmount) and paymentStatus are recalculated from the
 * records, in the same transaction, so they can never drift apart.
 */
import { randomUUID } from 'node:crypto';
import { audit } from './audit.js';
import { collections, inTransaction, nextId, nextNumber } from './db.js';
import { now, parseDate, toJson, today } from './dates.js';
import { conflict, notFound, validationProblem, ValidationErrors } from './http.js';
import {
  bookingDto, GROUND_TYPES, PAYMENT_MODES, PAYMENT_STATUS, paymentDto, paymentStatusOf, pickKey, toDecimal128, toPaise, toRupees,
} from './model.js';
import { containsRegex, withCustomers } from './query.js';

const MAX_PAISE = 99_999_999_900;
export const money = (/** @type {number} */ paise) =>
  (paise < 0 ? '-₹ ' : '₹ ') + Math.abs(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Request field names (and the error keys React maps back onto its inputs):
 * the Receive Payment / Refund forms use amount, paymentDate, paymentMode, referenceNumber, receivedBy, notes;
 * the booking form's advance section uses advanceAmount, paymentDate, paymentMode, paymentReference, paymentReceivedBy.
 */
const FIELDS = {
  payment: { amount: 'amount', date: 'paymentDate', mode: 'paymentMode', reference: 'referenceNumber', receivedBy: 'receivedBy', notes: 'notes' },
  bookingAdvance: { amount: 'advanceAmount', date: 'paymentDate', mode: 'paymentMode', reference: 'paymentReference', receivedBy: 'paymentReceivedBy', notes: 'paymentNotes' },
};
const errorKey = (/** @type {string} */ field) => field.charAt(0).toUpperCase() + field.slice(1);

/**
 * Reads and checks payment fields from a request body.
 * @param {any} body @param {{ form?: keyof typeof FIELDS, refund?: boolean }} [o]
 */
export function readPaymentFields(body, o = {}) {
  const f = FIELDS[o.form ?? 'payment'];
  const errors = new ValidationErrors();
  const text = (/** @type {unknown} */ v) => (v == null ? '' : String(v).trim());

  let amount = 0;
  const rawAmount = body[f.amount];
  if (rawAmount == null || rawAmount === '') errors.add(errorKey(f.amount), 'Please enter the amount.');
  else if (!Number.isFinite(Number(rawAmount))) errors.add(errorKey(f.amount), 'The amount must be a number.');
  else {
    amount = Math.round(Number(rawAmount) * 100);
    if (amount <= 0) errors.add(errorKey(f.amount), 'Amount must be greater than zero.');
    else if (amount > MAX_PAISE) errors.add(errorKey(f.amount), 'Amount is too large.');
  }

  const paymentDate = text(body[f.date]) ? parseDate(text(body[f.date])) : today();
  if (!paymentDate) errors.add(errorKey(f.date), 'Please enter a valid payment date.');

  const paymentMode = text(body[f.mode]) ? pickKey(PAYMENT_MODES, text(body[f.mode])) : 'Cash';
  if (!paymentMode) errors.add(errorKey(f.mode), 'Please select a valid payment mode.');

  const receivedBy = text(body[f.receivedBy]);
  if (!receivedBy) errors.add(errorKey(f.receivedBy), o.refund ? 'Please enter who paid out the refund.' : 'Please enter who received the payment.');
  else if (receivedBy.length > 100) errors.add(errorKey(f.receivedBy), 'The name can be at most 100 characters.');

  const referenceNumber = text(body[f.reference]);
  if (referenceNumber.length > 100) errors.add(errorKey(f.reference), 'The reference number can be at most 100 characters.');
  const notes = text(body[f.notes]);
  if (notes.length > 500) errors.add(errorKey(f.notes), 'Notes can be at most 500 characters.');
  const requestId = text(body.requestId).slice(0, 100) || randomUUID();

  return {
    errors,
    value: { amount, paymentDate: /** @type {Date} */ (paymentDate), paymentMode: /** @type {string} */ (paymentMode), receivedBy, referenceNumber, notes, requestId },
  };
}

/** Sum of a booking's active payments in paise: Advance + Collection − Refund. */
export async function receivedFor(/** @type {number} */ bookingId, /** @type {import('mongodb').ClientSession | undefined} */ session) {
  const { payments } = await collections();
  const rows = await payments.find({ bookingId, isVoided: { $ne: true } }, { session, projection: { kind: 1, amount: 1 } }).toArray();
  return rows.reduce((s, p) => s + (p.kind === 'Refund' ? -1 : 1) * toPaise(p.amount), 0);
}

/**
 * Recalculates a booking's received/pending amounts and payment status from its payment records (in the
 * transaction). Writing the booking also makes a simultaneous payment on the same booking conflict and re-run.
 * @param {import('mongodb').ClientSession} session @param {import('./model.js').BookingDoc} booking
 */
export async function refreshBookingSummary(session, booking) {
  const { bookings } = await collections();
  const total = toPaise(booking.totalAmount);
  const received = await receivedFor(booking._id, session);
  if (received < 0) throw validationProblem({ Amount: ['Refunds cannot be more than the amount received.'] });
  if (received > total) throw validationProblem({ Amount: [`Payments cannot be more than the booking total (${money(total)}).`] });
  const set = { advanceAmount: toDecimal128(received), remainingAmount: toDecimal128(total - received), paymentStatus: paymentStatusOf(total, received) };
  await bookings.updateOne({ _id: booking._id }, { $set: set }, { session });
  Object.assign(booking, set);
  return { total, received };
}

/**
 * Inserts one payment record for a booking (in the transaction) and writes the audit entry.
 * @param {import('mongodb').ClientSession} session @param {import('./model.js').BookingDoc} booking
 * @param {'Advance' | 'Collection' | 'Refund'} kind @param {ReturnType<typeof readPaymentFields>['value']} v @param {string} user
 */
export async function insertPayment(session, booking, kind, v, user) {
  const { payments } = await collections();
  if (await payments.findOne({ requestId: v.requestId }, { session, projection: { _id: 1 } }))
    throw conflict('This payment was already recorded (the form was sent twice).');
  /** @type {import('./model.js').PaymentDoc} */
  const doc = {
    _id: await nextId('payments', session),
    receiptNumber: await nextNumber('RCP', now().getUTCFullYear(), session),
    bookingId: booking._id, customerId: booking.customerId, kind,
    paymentDate: v.paymentDate, amount: toDecimal128(v.amount), paymentMode: v.paymentMode, receivedBy: v.receivedBy,
    requestId: v.requestId, createdDate: now(), createdBy: user,
  };
  if (v.referenceNumber) doc.referenceNumber = v.referenceNumber;
  if (v.notes) doc.notes = v.notes;
  await payments.insertOne(doc, { session });
  await audit(session, { by: user, action: 'Create', entity: 'Payment', entityId: doc._id, after: doc });
  return doc;
}

/** Turns a duplicate requestId (two identical submits at the same moment) into a clear message. */
async function guard(/** @type {() => Promise<any>} */ work) {
  try {
    return await work();
  } catch (e) {
    if (/** @type {any} */ (e)?.code === 11000) throw conflict('This payment was already recorded (the form was sent twice).');
    throw e;
  }
}

async function loadBooking(/** @type {number} */ id, /** @type {import('mongodb').ClientSession} */ session) {
  const { bookings } = await collections();
  const booking = await bookings.findOne({ _id: id }, { session });
  if (!booking) throw notFound();
  return booking;
}

const result = async (/** @type {import('./model.js').BookingDoc} */ booking, /** @type {import('./model.js').PaymentDoc} */ payment, /** @type {string} */ message) => {
  await withCustomers([booking]);
  return { data: { booking: bookingDto(booking), payment: paymentDto(payment) }, message };
};

// ---------------- Commands ----------------

/** POST /api/bookings/5/payments : receive a full or partial pending payment. */
export const receive = (/** @type {number} */ bookingId, /** @type {any} */ body, /** @type {string} */ user) => guard(() => inTransaction(async (session) => {
  const booking = await loadBooking(bookingId, session);
  if (booking.status === 'Cancelled') throw conflict('This booking is cancelled. Record a refund instead of a payment.');
  const { errors, value } = readPaymentFields(body);
  const pending = toPaise(booking.totalAmount) - await receivedFor(bookingId, session);
  if (errors.isValid && pending <= 0) errors.add('', 'This booking is already fully paid.');
  else if (errors.isValid && value.amount > pending) errors.add('Amount', `Amount cannot be more than the pending amount (${money(pending)}).`);
  if (!errors.isValid) throw validationProblem(errors.items);

  const payment = await insertPayment(session, booking, 'Collection', value, user);
  await refreshBookingSummary(session, booking);
  return result(booking, payment, `Payment of ${money(value.amount)} received for ${booking.bookingNumber} (receipt ${payment.receiptNumber}).`);
}));

/** POST /api/bookings/5/refunds : money paid back to the customer (counts as a debit). */
export const refund = (/** @type {number} */ bookingId, /** @type {any} */ body, /** @type {string} */ user) => guard(() => inTransaction(async (session) => {
  const booking = await loadBooking(bookingId, session);
  const { errors, value } = readPaymentFields(body, { refund: true });
  const received = await receivedFor(bookingId, session);
  if (errors.isValid && value.amount > received) errors.add('Amount', `A refund cannot be more than the amount received (${money(received)}).`);
  if (!errors.isValid) throw validationProblem(errors.items);

  const payment = await insertPayment(session, booking, 'Refund', value, user);
  await refreshBookingSummary(session, booking);
  return result(booking, payment, `Refund of ${money(value.amount)} recorded for ${booking.bookingNumber} (receipt ${payment.receiptNumber}).`);
}));

/** PUT /api/payments/5 : correct a payment's date, amount, mode, reference, receiver or notes (audited). */
export const update = (/** @type {number} */ paymentId, /** @type {any} */ body, /** @type {string} */ user) => inTransaction(async (session) => {
  const { payments } = await collections();
  const before = await payments.findOne({ _id: paymentId }, { session });
  if (!before) throw notFound();
  if (before.isVoided) throw conflict('A voided payment cannot be edited.');
  const booking = await loadBooking(before.bookingId, session);
  const { errors, value } = readPaymentFields({ ...body, requestId: before.requestId }, { refund: before.kind === 'Refund' });
  if (!errors.isValid) throw validationProblem(errors.items);

  /** @type {import('./model.js').PaymentDoc} */
  const after = { ...before, paymentDate: value.paymentDate, amount: toDecimal128(value.amount), paymentMode: value.paymentMode,
    receivedBy: value.receivedBy, modifiedDate: now(), modifiedBy: user };
  if (value.referenceNumber) after.referenceNumber = value.referenceNumber; else delete after.referenceNumber;
  if (value.notes) after.notes = value.notes; else delete after.notes;
  await payments.replaceOne({ _id: paymentId }, after, { session });
  await refreshBookingSummary(session, booking);   // checks the new totals (no more than the booking total)
  await audit(session, { by: user, action: 'Update', entity: 'Payment', entityId: paymentId, before, after });
  return result(booking, after, `Payment ${after.receiptNumber} updated.`);
});

/** POST /api/payments/5/void : cancels a payment record but keeps it for history. */
export const voidPayment = (/** @type {number} */ paymentId, /** @type {any} */ body, /** @type {string} */ user) => inTransaction(async (session) => {
  const { payments } = await collections();
  const before = await payments.findOne({ _id: paymentId }, { session });
  if (!before) throw notFound();
  if (before.isVoided) throw conflict('This payment is already voided.');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) throw validationProblem({ Reason: ['Please enter why this payment is being voided.'] });
  if (reason.length > 200) throw validationProblem({ Reason: ['The reason can be at most 200 characters.'] });
  const booking = await loadBooking(before.bookingId, session);

  const after = { ...before, isVoided: true, voidedReason: reason, voidedAt: now(), voidedBy: user };
  await payments.replaceOne({ _id: paymentId }, after, { session });
  await refreshBookingSummary(session, booking);
  await audit(session, { by: user, action: 'Void', entity: 'Payment', entityId: paymentId, before, after });
  return result(booking, after, `Payment ${after.receiptNumber} voided. The booking's balance has been updated.`);
});

// ---------------- Queries ----------------

/** Payments of one booking, oldest first (voided ones included, marked). */
export async function forBooking(/** @type {number} */ bookingId) {
  const { payments } = await collections();
  return (await payments.find({ bookingId }).sort({ paymentDate: 1, _id: 1 }).toArray()).map(paymentDto);
}

/** Adds the distinct "received by" names to each booking (for lists and reports). */
export async function withReceivers(/** @type {import('./model.js').BookingDoc[]} */ list) {
  if (list.length === 0) return list;
  const { payments } = await collections();
  const rows = await payments.find({ bookingId: { $in: list.map((b) => b._id) }, isVoided: { $ne: true }, kind: { $ne: 'Refund' } },
    { projection: { bookingId: 1, receivedBy: 1 } }).sort({ paymentDate: 1, _id: 1 }).toArray();
  /** @type {Map<number, Set<string>>} */
  const map = new Map();
  for (const r of rows) (map.get(r.bookingId) ?? map.set(r.bookingId, new Set()).get(r.bookingId))?.add(r.receivedBy);
  for (const b of list) b.receivedBy = [...(map.get(b._id) ?? [])];
  return list;
}

/**
 * GET /api/payments/pending : bookings that still have money to collect (cancelled bookings excluded).
 * @param {{ search?: string, groundType?: string, paymentStatus?: string, from?: Date | null, to?: Date | null }} q
 */
export async function pending(q) {
  const { bookings } = await collections();
  /** @type {Record<string, unknown>[]} */
  const and = [{ status: { $ne: 'Cancelled' } }, { paymentStatus: { $in: ['Unpaid', 'PartiallyPaid'] } }];
  if (q.groundType) and.push({ groundType: q.groundType });
  if (q.paymentStatus) and.push({ paymentStatus: q.paymentStatus });
  if (q.from) and.push({ startDateTime: { $gte: q.from } });
  if (q.to) and.push({ startDateTime: { $lt: new Date(q.to.getTime() + 86_400_000) } });
  if (q.search?.trim()) {
    const { customerIdsMatching } = await import('./query.js');
    const rx = containsRegex(q.search.trim());
    and.push({ $or: [{ customerId: { $in: await customerIdsMatching(q.search.trim()) } }, { bookingNumber: rx }, { eventName: rx }] });
  }
  const rows = await withReceivers(await withCustomers(await bookings.find({ $and: and }).sort({ startDateTime: 1, _id: 1 }).toArray()));
  const items = rows.map((b) => ({
    bookingId: b._id, bookingNumber: b.bookingNumber, customerId: b.customerId,
    customerName: b.customer?.customerName ?? '', mobileNumber: b.customer?.mobileNumber ?? '',
    eventName: b.eventName, bookingDate: toJson(b.createdDate), eventDate: toJson(b.startDateTime),
    groundType: b.groundType ?? 'FullGround', groundTypeText: GROUND_TYPES[b.groundType ?? 'FullGround'],
    totalAmount: toRupees(toPaise(b.totalAmount)), receivedAmount: toRupees(toPaise(b.advanceAmount)),
    pendingAmount: toRupees(toPaise(b.remainingAmount)),
    paymentStatus: b.paymentStatus ?? 'Unpaid', paymentStatusText: PAYMENT_STATUS[b.paymentStatus ?? 'Unpaid'],
    status: b.status,
  }));
  const sum = (/** @type {'totalAmount' | 'receivedAmount' | 'pendingAmount'} */ f) => toRupees(items.reduce((s, r) => s + Math.round(r[f] * 100), 0));
  return { items, count: items.length, totals: { totalAmount: sum('totalAmount'), receivedAmount: sum('receivedAmount'), pendingAmount: sum('pendingAmount') } };
}
