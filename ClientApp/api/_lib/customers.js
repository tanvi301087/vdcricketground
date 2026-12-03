// @ts-check
import { collections, inTransaction, nextId } from './db.js';
import { now, toJson } from './dates.js';
import { conflict, notFound, validationProblem, ValidationErrors } from './http.js';
import { bookingDto, clampPage, customerDto, paged, toPaise, toRupees } from './model.js';
import { containsRegex } from './query.js';

export const PAGE_SIZE = 10;

/** The checks the C# model attributes did (Models/Customer.cs), on the values exactly as sent. */
function validateInput(/** @type {any} */ input) {
  const errors = new ValidationErrors();
  const str = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : v == null ? null : String(v));
  const name = str(input.customerName);
  const mobile = str(input.mobileNumber);
  const email = str(input.email);
  const address = str(input.address);
  const city = str(input.city);
  const tooLong = (/** @type {string | null} */ v, /** @type {number} */ max, /** @type {string} */ field, /** @type {string} */ display) => {
    if (v != null && v.length > max) errors.add(field, `The field ${display} must be a string with a maximum length of ${max}.`);
  };

  if (!name || !name.trim()) errors.add('CustomerName', 'Please enter the customer name.');
  tooLong(name, 100, 'CustomerName', 'Customer Name');
  if (!mobile || !mobile.trim()) errors.add('MobileNumber', 'Please enter the mobile number.');
  else {
    tooLong(mobile, 15, 'MobileNumber', 'Mobile Number');
    if (!/^\+?[0-9]{10,14}$/.test(mobile)) errors.add('MobileNumber', 'Enter a valid mobile number (10 to 14 digits, optional +).');
  }
  // [EmailAddress]: exactly one "@", not first or last.
  if (email != null && !(email.indexOf('@') > 0 && email.indexOf('@') === email.lastIndexOf('@') && !email.endsWith('@')))
    errors.add('Email', 'Enter a valid email address.');
  tooLong(email, 100, 'Email', 'Email Address');
  tooLong(address, 250, 'Address', 'Address');
  tooLong(city, 50, 'City', 'City');

  /** Trims values, removes spaces from the mobile number, stores empty optional fields as missing (NULL). */
  const clean = (/** @type {string | null} */ v) => (v == null || !v.trim() ? undefined : v.trim());
  return {
    errors,
    values: {
      customerName: name?.trim() ?? '',
      mobileNumber: (mobile ?? '').replaceAll(' ', '').trim(),
      email: clean(email), address: clean(address), city: clean(city),
    },
  };
}

async function duplicateMobile(/** @type {string} */ mobile, /** @type {number | null} */ exceptId, /** @type {ValidationErrors} */ errors) {
  if (!mobile) return;
  const { customers } = await collections();
  // Equality ignores case through the collection's collation, like SQL Server.
  const existing = await customers.findOne(exceptId == null ? { mobileNumber: mobile } : { mobileNumber: mobile, _id: { $ne: exceptId } });
  if (existing) errors.add('MobileNumber', `This mobile number is already registered to "${existing.customerName}".`);
}

const isDuplicateKey = (/** @type {any} */ e) => e?.code === 11000;

// ---------------- Queries ----------------

/** GET /api/customers?search=&page= : sorted by name, with each customer's booking count. */
export async function search(/** @type {string | undefined} */ text, /** @type {number} */ page) {
  const { customers } = await collections();
  const filter = text?.trim()
    ? { $or: [{ customerName: containsRegex(text.trim()) }, { mobileNumber: containsRegex(text.trim()) }] }
    : {};
  const count = await customers.countDocuments(filter);
  page = clampPage(page, count, PAGE_SIZE);
  const rows = await customers.aggregate([
    { $match: filter },
    { $sort: { customerName: 1, _id: 1 } },
    { $skip: (page - 1) * PAGE_SIZE },
    { $limit: PAGE_SIZE },
    { $lookup: { from: 'bookings', localField: '_id', foreignField: 'customerId', pipeline: [{ $count: 'n' }], as: 'bookingCount' } },
  ]).toArray();
  const items = rows.map((r) => ({
    id: r._id, customerName: r.customerName, mobileNumber: r.mobileNumber,
    email: r.email ?? null, city: r.city ?? null, createdDate: toJson(r.createdDate),
    bookingCount: r.bookingCount[0]?.n ?? 0,
  }));
  return paged(items, count, page, PAGE_SIZE);
}

/** GET /api/customers/lookup : "Name (Mobile)" for the booking form's dropdown. */
export async function lookup() {
  const { customers } = await collections();
  const rows = await customers.find({}, { projection: { customerName: 1, mobileNumber: 1 } }).sort({ customerName: 1, _id: 1 }).toArray();
  return rows.map((c) => ({ id: c._id, text: `${c.customerName} (${c.mobileNumber})` }));
}

/** GET /api/customers/5 : customer, booking history (newest first) and totals of active bookings. */
export async function details(/** @type {number} */ id) {
  const { customers, bookings } = await collections();
  const customer = await customers.findOne({ _id: id });
  if (!customer) throw notFound();
  const history = await bookings.find({ customerId: id }).sort({ startDateTime: -1, _id: -1 }).toArray();
  const active = history.filter((b) => b.status !== 'Cancelled');
  const sum = (/** @type {'totalAmount' | 'advanceAmount' | 'remainingAmount'} */ f) => toRupees(active.reduce((s, b) => s + toPaise(b[f]), 0));
  return {
    customer: customerDto(customer),
    bookings: history.map((b) => bookingDto(b, customer)),
    activeBookings: active.length,
    totalAmount: sum('totalAmount'), advanceAmount: sum('advanceAmount'), remainingAmount: sum('remainingAmount'),
  };
}

// ---------------- Commands ----------------

/** POST /api/customers */
export async function create(/** @type {any} */ input) {
  const { errors, values } = validateInput(input);
  await duplicateMobile(values.mobileNumber, null, errors);
  if (!errors.isValid) throw validationProblem(errors.items);

  const { customers } = await collections();
  const doc = /** @type {import('./model.js').CustomerDoc} */ ({
    _id: await nextId('customers', undefined), ...stripUndefined(values), createdDate: now(), rowVersion: 0,
  });
  try {
    await customers.insertOne(doc);
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    // Same mobile number saved by someone else a moment ago: the unique index caught it.
    await duplicateMobile(values.mobileNumber, null, errors);
    if (errors.isValid) errors.add('MobileNumber', 'This mobile number is already registered.');
    throw validationProblem(errors.items);
  }
  return { data: customerDto(doc), message: `Customer "${doc.customerName}" added successfully.` };
}

/** PUT /api/customers/5 */
export async function update(/** @type {number} */ id, /** @type {any} */ input) {
  const { customers } = await collections();
  const customer = await customers.findOne({ _id: id });
  if (!customer) throw notFound();

  const { errors, values } = validateInput(input);
  await duplicateMobile(values.mobileNumber, id, errors);
  if (!errors.isValid) throw validationProblem(errors.items);

  const modifiedDate = now();
  /** @type {Record<string, unknown>} */
  const set = { customerName: values.customerName, mobileNumber: values.mobileNumber, modifiedDate };
  /** @type {Record<string, ''>} */
  const unset = {};
  for (const f of /** @type {const} */ (['email', 'address', 'city'])) {
    if (values[f] === undefined) unset[f] = '';
    else set[f] = values[f];
  }
  try {
    // Only the editable fields change; rowVersion (used by booking saves) is left alone.
    const result = await customers.updateOne({ _id: id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
    if (result.matchedCount === 0) throw notFound();
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    await duplicateMobile(values.mobileNumber, id, errors);
    if (errors.isValid) errors.add('MobileNumber', 'This mobile number is already registered.');
    throw validationProblem(errors.items);
  }
  const saved = { ...customer, ...stripUndefined(values), modifiedDate };
  for (const f of /** @type {const} */ (['email', 'address', 'city'])) if (values[f] === undefined) delete saved[f];
  return { data: customerDto(saved), message: 'Customer details updated successfully.' };
}

/**
 * DELETE /api/customers/5 : only when the customer has no bookings. In a transaction, so a booking saved for
 * the same customer at the same moment conflicts with the delete (design D8).
 */
export function remove(/** @type {number} */ id) {
  return inTransaction(async (session) => {
    const { customers, bookings } = await collections();
    const customer = await customers.findOne({ _id: id }, { session });
    if (!customer) throw notFound();
    const bookingCount = await bookings.countDocuments({ customerId: id }, { session });
    if (bookingCount > 0)
      throw conflict(`"${customer.customerName}" cannot be deleted because they have ${bookingCount} booking(s). ` +
        'Customers with booking history are kept for your records.');
    await customers.deleteOne({ _id: id }, { session });
    return { data: customerDto(customer), message: `Customer "${customer.customerName}" deleted.` };
  });
}

/** @template {Record<string, unknown>} T @param {T} o @returns {T} */
function stripUndefined(o) {
  return /** @type {T} */ (Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)));
}
