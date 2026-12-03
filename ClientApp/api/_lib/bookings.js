// @ts-check
import { collections, inTransaction, nextBookingNumber, nextId } from './db.js';
import { addDays, dateOnly, daysBetween, fmtDate, fmtDateTime, now, parseDate, parseTime } from './dates.js';
import { conflict, notFound, validationProblem, ValidationErrors } from './http.js';
import { audit } from './audit.js';
import {
  bookingDto, clampPage, endDate, eventPeriod, GROUND_TYPES, MAX_EVENT_DAYS, paged, PAYMENT_STATUS, paymentStatusOf, pickKey,
  startDate, STATUSES, toDecimal128, toPaise,
} from './model.js';
import { forBooking, insertPayment, money, readPaymentFields, receivedFor, refreshBookingSummary, withReceivers } from './payments.js';
import { containsRegex, customerIdsMatching, overlapping, withCustomers } from './query.js';

export const PAGE_SIZE = 10;
const DAY_MS = 86_400_000;

/** Enum text as ASP.NET binds it: case-insensitive name, or its number. Undefined when not a status. */
export function parseStatus(/** @type {unknown} */ value) {
  if (typeof value === 'number' && Number.isInteger(value)) return STATUSES[value];
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return STATUSES[Number(text)];
  return STATUSES.find((s) => s.toLowerCase() === text.toLowerCase());
}

// ---------------- Queries ----------------

/** GET /api/bookings?search=&date=&status=&groundType=&paymentStatus=&page= (newest event first). */
export async function search(/** @type {{ search?: string, date?: Date | null, status?: string, groundType?: string, paymentStatus?: string, page: number }} */ q) {
  const { bookings } = await collections();
  /** @type {Record<string, unknown>[]} */
  const and = [];
  if (q.search?.trim()) {
    const s = q.search.trim();
    // Customer name/mobile live in "customers": find those ids first (design D2).
    and.push({ $or: [{ customerId: { $in: await customerIdsMatching(s) } }, { bookingNumber: containsRegex(s) }, { eventName: containsRegex(s) }] });
  }
  if (q.date) and.push(overlapping(dateOnly(q.date), addDays(dateOnly(q.date), 1)));
  if (q.status) and.push({ status: q.status });
  if (q.groundType) and.push({ groundType: q.groundType });
  if (q.paymentStatus) and.push({ paymentStatus: q.paymentStatus });
  const filter = and.length ? { $and: and } : {};

  const count = await bookings.countDocuments(filter);
  const page = clampPage(q.page, count, PAGE_SIZE);
  const rows = await bookings.find(filter).sort({ startDateTime: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
  await withCustomers(rows);
  await withReceivers(rows);
  return paged(rows.map((b) => bookingDto(b)), count, page, PAGE_SIZE);
}

export async function get(/** @type {number} */ id) {
  const { bookings } = await collections();
  const booking = await bookings.findOne({ _id: id });
  if (booking) await withCustomers([booking]);
  return booking;
}

/** GET /api/bookings/5 : the booking plus other bookings on the same day(s). */
export async function details(/** @type {number} */ id) {
  const booking = await get(id);
  if (!booking) throw notFound();
  await withReceivers([booking]);
  const sameDay = (await bookingsInRange(startDate(booking), endDate(booking))).filter((b) => b._id !== booking._id);
  return { booking: bookingDto(booking), sameDay: sameDay.map((b) => bookingDto(b)), payments: await forBooking(id) };
}

/** All bookings (including cancelled) that take place, even partly, between two dates (inclusive). Active first. */
export async function bookingsInRange(/** @type {Date} */ fromDate, /** @type {Date} */ toDate) {
  const { bookings } = await collections();
  const rows = await bookings.find(overlapping(dateOnly(fromDate), addDays(dateOnly(toDate), 1))).sort({ startDateTime: 1, _id: 1 }).toArray();
  await withCustomers(rows);
  // Cancelled ones last; within each group by start time (sort is stable).
  return rows.sort((a, b) => Number(a.status === 'Cancelled') - Number(b.status === 'Cancelled'));
}

/** Active bookings overlapping [start, end): existing.Start < new.End AND new.Start < existing.End. Back-to-back is fine. */
async function conflicts(/** @type {Date} */ start, /** @type {Date} */ end, /** @type {number | null} */ excludeId, /** @type {import('mongodb').ClientSession} */ session) {
  const { bookings } = await collections();
  /** @type {Record<string, unknown>} */
  const filter = { status: { $ne: 'Cancelled' }, startDateTime: { $lt: end }, endDateTime: { $gt: start } };
  if (excludeId != null) filter._id = { $ne: excludeId };
  const rows = await bookings.find(filter, { session }).sort({ startDateTime: 1, _id: 1 }).toArray();
  return withCustomers(rows);
}

/** GET /api/bookings/availability : live check used by the booking form. */
export async function availability(/** @type {{ startDate: Date, startTime: number | null, endDate: Date | null, endTime: number | null, excludeId: number | null }} */ q) {
  const first = dateOnly(q.startDate);
  let lastDate = dateOnly(q.endDate ?? q.startDate);
  if (lastDate < first) lastDate = first;
  if (daysBetween(first, lastDate) >= MAX_EVENT_DAYS) lastDate = addDays(first, MAX_EVENT_DAYS - 1);

  const range = (await bookingsInRange(first, lastDate)).filter((b) => b._id !== q.excludeId && b.status !== 'Cancelled');
  const start = q.startTime != null ? new Date(first.getTime() + q.startTime) : null;
  const end = q.endDate && q.endTime != null ? new Date(dateOnly(q.endDate).getTime() + q.endTime) : null;
  const dateText = lastDate > first ? `${fmtDate(first)} to ${fmtDate(lastDate)}` : fmtDate(first);
  const overlaps = (/** @type {import('./model.js').BookingDoc} */ b) => !!(start && end && b.startDateTime < end && start < b.endDateTime);

  /** @type {boolean | null} */
  let available = null;
  let message;
  if (start && end && end > start) {
    const clashes = range.filter(overlaps);
    available = clashes.length === 0;
    message = available
      ? `Available: ${fmtDateTime(start)} to ${fmtDateTime(end)} is free.`
      : `Not available: this period overlaps ${clashes.length} existing booking(s).`;
  } else if (start && end) {
    message = 'The event end must be later than the event start.';
  } else {
    message = range.length === 0 ? `${dateText}: fully available.` : `${dateText}: ${range.length} booking(s). Choose a time that does not overlap.`;
  }
  return {
    available, message,
    bookings: range.map((b) => ({
      id: b._id, bookingNumber: b.bookingNumber, customer: b.customer?.customerName ?? null, eventName: b.eventName,
      time: eventPeriod(b), status: b.status, overlaps: overlaps(b),
    })),
  };
}

// ---------------- Create / update ----------------

/**
 * Reads the booking form like ASP.NET model binding and checks the field rules of BookingFormViewModel.
 * @param {any} body
 */
function readForm(body) {
  const errors = new ValidationErrors();
  const bindError = (/** @type {string} */ field) => errors.add('$.' + field, `The value for ${field} is not valid.`);

  const customerId = body.customerId == null || body.customerId === '' ? null : Number(body.customerId);
  if (customerId != null && !Number.isInteger(customerId)) bindError('customerId');
  const eventName = body.eventName == null ? '' : String(body.eventName);
  const dateOrNull = (/** @type {string} */ f) => {
    if (body[f] == null || body[f] === '') return null;
    const d = parseDate(body[f]);
    if (!d) bindError(f);
    return d;
  };
  const timeOrNull = (/** @type {string} */ f) => {
    if (body[f] == null || body[f] === '') return null;
    const t = parseTime(body[f]);
    if (t == null) bindError(f);
    return t;
  };
  const moneyOrNull = (/** @type {string} */ f) => {
    if (body[f] == null || body[f] === '') return null;
    const n = typeof body[f] === 'number' ? body[f] : Number(body[f]);
    if (!Number.isFinite(n)) {
      bindError(f);
      return null;
    }
    return Math.round(n * 100);   // paise
  };
  const form = {
    customerId: customerId != null && Number.isInteger(customerId) ? customerId : null,
    eventName,
    startDate: dateOrNull('startDate'), startTime: timeOrNull('startTime'),
    endDate: dateOrNull('endDate'), endTime: timeOrNull('endTime'),
    totalAmount: moneyOrNull('totalAmount'), advanceAmount: moneyOrNull('advanceAmount'),
    status: body.status == null || body.status === '' ? 'Confirmed' : parseStatus(body.status),
    notes: body.notes == null ? null : String(body.notes),
    groundType: pickKey(GROUND_TYPES, body.groundType),
  };
  if (form.status === undefined) bindError('status');
  if (!form.groundType) errors.add('GroundType', 'Please select the ground type.');

  // [Required], [StringLength], [Range] on BookingFormViewModel
  if (form.customerId == null && !errors.items['$.customerId']) errors.add('CustomerId', 'Please select a customer.');
  if (!eventName.trim()) errors.add('EventName', 'Please enter the event name or type.');
  else if (eventName.length > 100) errors.add('EventName', 'The field Event Name / Type must be a string with a maximum length of 100.');
  if (!form.startDate && !errors.items['$.startDate']) errors.add('StartDate', 'Please select the event start date.');
  if (form.startTime == null && !errors.items['$.startTime']) errors.add('StartTime', 'Please enter the start time.');
  if (!form.endDate && !errors.items['$.endDate']) errors.add('EndDate', 'Please select the event end date.');
  if (form.endTime == null && !errors.items['$.endTime']) errors.add('EndTime', 'Please enter the end time.');
  if (form.totalAmount == null) { if (!errors.items['$.totalAmount']) errors.add('TotalAmount', 'Please enter the total amount.'); }
  else if (form.totalAmount < 100 || form.totalAmount > 99_999_999_900) errors.add('TotalAmount', 'Total amount must be greater than zero.');
  if (form.advanceAmount != null && (form.advanceAmount < 0 || form.advanceAmount > 99_999_999_900))
    errors.add('AdvanceAmount', 'Advance amount cannot be negative.');
  if (form.notes != null && form.notes.length > 500) errors.add('Notes', 'The field Notes must be a string with a maximum length of 500.');

  const startDateTime = form.startDate && form.startTime != null ? new Date(dateOnly(form.startDate).getTime() + form.startTime) : null;
  const endDateTime = form.endDate && form.endTime != null ? new Date(dateOnly(form.endDate).getTime() + form.endTime) : null;
  return { form, startDateTime, endDateTime, annotationErrors: errors };
}

/**
 * POST /api/bookings (id null) or PUT /api/bookings/5.
 * Runs in a transaction that first writes the shared "plot" lock document, so two admins cannot book the same
 * slot at the same moment: MongoDB rejects one of the two, which then runs again and sees the other (design D7).
 */
export async function save(/** @type {any} */ body, /** @type {number | null} */ id, /** @type {string} */ user) {
  try {
    const booking = await inTransaction((session) => saveInTransaction(session, body, id, user));
    const message = id != null
      ? `Booking ${booking.bookingNumber} updated successfully.`
      : `Booking ${booking.bookingNumber} created: ${eventPeriod(booking)}.`;
    return { data: bookingDto(booking), message };
  } catch (e) {
    // Unique booking number or a database rule rejected the save.
    if (/** @type {any} */ (e)?.code === 11000 || /** @type {any} */ (e)?.code === 121)
      throw validationProblem({ '': ['Another booking or payment was saved at the same moment. Please check and try again.'] });
    throw e;
  }
}

/** @param {import('mongodb').ClientSession} session @param {any} body @param {number | null} id @param {string} user */
async function saveInTransaction(session, body, id, user) {
  const { bookings, customers, locks } = await collections();
  // Every booking save writes this one document first, so concurrent saves can't both succeed (D7).
  await locks.updateOne({ _id: 'plot' }, { $inc: { v: 1 } }, { session });

  /** @type {import('./model.js').BookingDoc | null} */
  let existing = null;
  if (id != null) {
    existing = await bookings.findOne({ _id: id }, { session });
    if (!existing) throw notFound();
    if (existing.status === 'Cancelled') throw conflict('Cancelled bookings cannot be edited.');
  }

  const { form, startDateTime, endDateTime, annotationErrors } = readForm(body);
  const isNew = id == null;
  const errors = new ValidationErrors();
  const eventName = form.eventName.trim();
  const advance = form.advanceAmount ?? 0;

  // Business rules (BookingService.ValidateAsync), with the same messages.
  if (form.customerId != null && !(await customers.findOne({ _id: form.customerId }, { session, projection: { _id: 1 } })))
    errors.add('CustomerId', 'The selected customer does not exist.');
  // Past dates are allowed, so older bookings can be entered.
  if (form.startDate && form.endDate && dateOnly(form.endDate) < dateOnly(form.startDate))
    errors.add('EndDate', 'Event end date cannot be before the start date.');
  else if (startDateTime && endDateTime) {
    if (endDateTime <= startDateTime)
      errors.add('EndTime', 'End time must be later than start time. For an event that ends after midnight, set the end date to the next day.');
    else if ((endDateTime.getTime() - startDateTime.getTime()) / DAY_MS > MAX_EVENT_DAYS)
      errors.add('EndDate', `An event cannot be longer than ${MAX_EVENT_DAYS} days.`);
  }
  if (isNew && form.totalAmount != null && advance > form.totalAmount)
    errors.add('AdvanceAmount', 'Advance payment cannot be greater than the total amount.');
  // A new booking's advance becomes its first payment record, so who received it, when and how are needed.
  const advancePayment = isNew && advance > 0 ? readPaymentFields(body, { form: 'bookingAdvance' }) : null;
  if (advancePayment) for (const [k, msgs] of Object.entries(advancePayment.errors.items)) if (k !== 'AdvanceAmount') msgs.forEach((m) => errors.add(k, m));
  // An edit keeps the money already received (it changes only through payments).
  const received = existing ? await receivedFor(existing._id, session) : 0;
  if (existing && form.totalAmount != null && form.totalAmount < received)
    errors.add('TotalAmount', `Total amount cannot be less than the amount already received (${money(received)}).`);
  if (form.status === 'Cancelled')
    errors.add('Status', 'Use the "Cancel Booking" button to cancel a booking.');

  // Only check the calendar when the rest of the form is valid.
  if (errors.isValid && annotationErrors.isValid && startDateTime && endDateTime) {
    for (const c of await conflicts(startDateTime, endDateTime, isNew ? null : id, session))
      errors.add('', `Not available: the party plot is already booked for ${eventPeriod(c)} ` +
        `(${c.bookingNumber} - ${c.customer?.customerName ?? ''}, ${c.status}). ` +
        'Please choose other dates or a time that does not overlap.');
  }
  if (!errors.isValid || !annotationErrors.isValid) throw validationProblem(annotationErrors.merge(errors).items);

  // Mark the customer as "in use" in this transaction: deleting the same customer at the same moment then
  // conflicts, so a booking can never point to a deleted customer (D8).
  const touched = await customers.updateOne({ _id: /** @type {number} */ (form.customerId) }, { $inc: { rowVersion: 1 } }, { session });
  if (touched.matchedCount === 0) throw validationProblem({ CustomerId: ['The selected customer does not exist.'] });

  const total = /** @type {number} */ (form.totalAmount);
  const receivedNow = existing ? received : 0;   // a new booking's advance is added below as a payment
  /** @type {import('./model.js').BookingDoc} */
  const doc = {
    _id: existing?._id ?? await nextId('bookings', session),
    bookingNumber: existing?.bookingNumber ?? await nextBookingNumber(now().getUTCFullYear(), session),
    customerId: /** @type {number} */ (form.customerId),
    eventName,
    startDateTime: /** @type {Date} */ (startDateTime),
    endDateTime: /** @type {Date} */ (endDateTime),
    totalAmount: toDecimal128(total),
    advanceAmount: toDecimal128(receivedNow),            // = sum of payments
    remainingAmount: toDecimal128(total - receivedNow),  // business rule: always Total − Received
    paymentStatus: paymentStatusOf(total, receivedNow),
    groundType: /** @type {string} */ (form.groundType),
    status: /** @type {string} */ (form.status),
    createdDate: existing?.createdDate ?? now(),
  };
  if (form.notes?.trim()) doc.notes = form.notes.trim();
  if (existing) {
    doc.modifiedDate = now();
    doc.modifiedBy = user;
  }

  if (existing) await bookings.replaceOne({ _id: doc._id }, doc, { session });
  else await bookings.insertOne(doc, { session });
  if (advancePayment) {
    await insertPayment(session, doc, 'Advance', advancePayment.value, user);
    await refreshBookingSummary(session, doc);
  }
  if (!existing || toPaise(existing.totalAmount) !== total || existing.groundType !== doc.groundType)
    await audit(session, { by: user, action: existing ? 'Update' : 'Create', entity: 'Booking', entityId: doc._id, before: existing ?? undefined, after: doc });
  return doc;
}

// ---------------- Cancel / complete ----------------

/** POST /api/bookings/5/cancel : frees the slot and adds a dated note (with optional reason). */
export function cancel(/** @type {number} */ id, /** @type {string | undefined} */ reason, /** @type {any} */ refundBody, /** @type {string} */ user) {
  // In a transaction: an edit of the same booking at the same moment conflicts and is re-run.
  return inTransaction(async (session) => {
    const { bookings } = await collections();
    const booking = await bookings.findOne({ _id: id }, { session });
    if (!booking) throw notFound();
    if (booking.status === 'Cancelled') throw conflict('This booking is already cancelled.');

    const at = now();
    const note = `[Cancelled on ${fmtDateTime(at)}]` + (reason?.trim() ? ' Reason: ' + reason.trim() : '');
    const notes = booking.notes?.trim() ? `${booking.notes}\n${note}` : note;
    booking.status = 'Cancelled';
    booking.modifiedDate = at;
    booking.notes = notes.length > 500 ? notes.slice(0, 500) : notes;
    booking.modifiedBy = user;

    // Optional refund of money already received (decision 3: otherwise the money stays as income).
    let refundText = '';
    if (refundBody && refundBody.amount != null && refundBody.amount !== '' && Number(refundBody.amount) !== 0) {
      const { errors, value } = readPaymentFields(refundBody, { refund: true });
      const receivedSoFar = await receivedFor(id, session);
      if (errors.isValid && value.amount > receivedSoFar) errors.add('Amount', `A refund cannot be more than the amount received (${money(receivedSoFar)}).`);
      if (!errors.isValid) throw validationProblem(errors.items);
      await bookings.replaceOne({ _id: id }, booking, { session });
      const payment = await insertPayment(session, booking, 'Refund', value, user);
      await refreshBookingSummary(session, booking);
      refundText = ` Refund of ${money(value.amount)} recorded (receipt ${payment.receiptNumber}).`;
    } else {
      await bookings.replaceOne({ _id: id }, booking, { session });
    }
    await audit(session, { by: user, action: 'Update', entity: 'Booking', entityId: id, before: { status: 'Active' }, after: { status: 'Cancelled', reason: reason?.trim() ?? '' } });
    return { data: bookingDto(booking), message: `Booking ${booking.bookingNumber} has been cancelled. The date/time is now free.${refundText}` };
  });
}

/** POST /api/bookings/5/complete */
export function complete(/** @type {number} */ id) {
  return inTransaction(async (session) => {
    const { bookings } = await collections();
    const booking = await bookings.findOne({ _id: id }, { session });
    if (!booking) throw notFound();
    if (booking.status === 'Cancelled') throw conflict('A cancelled booking cannot be marked as completed.');
    booking.status = 'Completed';
    booking.modifiedDate = now();
    await bookings.replaceOne({ _id: id }, booking, { session });
    return { data: bookingDto(booking), message: `Booking ${booking.bookingNumber} marked as completed.` };
  });
}

