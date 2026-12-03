// @ts-check
import { collections } from './db.js';

/**
 * Case-insensitive "contains", like SQL Server's LIKE '%text%' with a CI collation.
 * The typed text is escaped, so characters such as + ( [ . are matched literally.
 */
export const containsRegex = (/** @type {string} */ text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/** Bookings that take place (even partly) between two moments: start < rangeEnd AND end > rangeStart. */
export const overlapping = (/** @type {Date} */ rangeStart, /** @type {Date} */ rangeEnd) =>
  ({ startDateTime: { $lt: rangeEnd }, endDateTime: { $gt: rangeStart } });

/** Ids of customers whose name or mobile contains the text (first step of a booking search, design D2). */
export async function customerIdsMatching(/** @type {string} */ text) {
  const { customers } = await collections();
  const rx = containsRegex(text);
  const rows = await customers.find({ $or: [{ customerName: rx }, { mobileNumber: rx }] }, { projection: { _id: 1 } }).toArray();
  return rows.map((c) => c._id);
}

/**
 * Attaches each booking's customer with one query (replaces EF's Include(b => b.Customer)).
 * @param {import('./model.js').BookingDoc[]} bookings
 */
export async function withCustomers(bookings) {
  const ids = [...new Set(bookings.map((b) => b.customerId))];
  if (ids.length === 0) return bookings;
  const { customers } = await collections();
  const byId = new Map((await customers.find({ _id: { $in: ids } }).toArray()).map((c) => [c._id, c]));
  for (const b of bookings) b.customer = byId.get(b.customerId) ?? null;
  return bookings;
}
