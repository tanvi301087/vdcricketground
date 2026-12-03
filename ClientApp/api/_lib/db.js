// @ts-check
import { randomBytes } from 'node:crypto';
import { MongoClient, ReadConcern, WriteConcern } from 'mongodb';
import { hashPassword } from './auth.js';
import { now } from './dates.js';

/**
 * MongoDB connection and collections. Same database layout as the .NET version and the migration tool
 * (docs/MONGODB_MIGRATION_DESIGN.md): adminUsers, customers, bookings, counters, locks, meta.
 *
 * Settings (Vercel → Project → Settings → Environment Variables):
 *   MONGODB_URI   mongodb+srv://partyplot_app:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority  (required)
 *   MONGODB_DB    database name (default PartyPlotBooking)
 */

/** Case-insensitive comparisons and sorting, like SQL Server's CI collation (design D9). */
export const CASE_INSENSITIVE = { locale: 'en', strength: 2 };

/** @type {Promise<{ client: MongoClient, db: import('mongodb').Db }> | undefined} */
let connecting;

/** One shared connection per running function instance (reused between requests). */
export function connect() {
  if (!connecting) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI is not set. Add it in Vercel → Settings → Environment Variables.');
    const client = new MongoClient(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 10_000 });
    connecting = client.connect()
      .then(async () => {
        const db = client.db(process.env.MONGODB_DB || 'PartyPlotBooking');
        await ensureSchema(db);
        return { client, db };
      })
      .catch((error) => {
        connecting = undefined;   // try again on the next request
        throw error;
      });
  }
  return connecting;
}

/** @typedef {import('./model.js').CustomerDoc} CustomerDoc @typedef {import('./model.js').BookingDoc} BookingDoc @typedef {import('./model.js').AdminDoc} AdminDoc */

export async function collections() {
  const { client, db } = await connect();
  return {
    client, db,
    adminUsers: /** @type {import('mongodb').Collection<AdminDoc>} */ (db.collection('adminUsers')),
    customers: /** @type {import('mongodb').Collection<CustomerDoc>} */ (db.collection('customers')),
    bookings: /** @type {import('mongodb').Collection<BookingDoc>} */ (db.collection('bookings')),
    counters: /** @type {import('mongodb').Collection<{ _id: string, seq: number }>} */ (db.collection('counters')),
    locks: /** @type {import('mongodb').Collection<{ _id: string, v: number }>} */ (db.collection('locks')),
    meta: /** @type {import('mongodb').Collection<any>} */ (db.collection('meta')),
    secrets: /** @type {import('mongodb').Collection<{ _id: string, key: string }>} */ (db.collection('appSecrets')),
  };
}

/**
 * Runs work in a transaction (snapshot reads, majority writes). If two transactions write the same document
 * at the same moment, MongoDB rejects one and the driver runs it again from the start (design D7, D8).
 * @template T @param {(session: import('mongodb').ClientSession) => Promise<T>} work @returns {Promise<T>}
 */
export async function inTransaction(work) {
  const { client } = await connect();
  const session = client.startSession();
  try {
    /** @type {T | undefined} */
    let result;
    await session.withTransaction(async (s) => {
      result = await work(s);
    }, { readConcern: new ReadConcern('snapshot'), writeConcern: new WriteConcern('majority'), readPreference: 'primary' });
    return /** @type {T} */ (result);
  } finally {
    await session.endSession();
  }
}

// ---------------- Counters: ids and booking numbers (design D5) ----------------

/**
 * @param {import('mongodb').ClientSession | undefined} session
 * @param {string} name @param {() => Promise<number>} currentMax
 */
async function nextValue(session, name, currentMax) {
  const { counters } = await collections();
  if (!(await counters.findOne({ _id: name }, { session }))) {
    // First use (e.g. a new year): start after the highest existing value.
    await counters.updateOne({ _id: name }, { $max: { seq: await currentMax() } }, { upsert: true, session });
  }
  const doc = await counters.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session });
  return /** @type {{ seq: number }} */ (doc).seq;
}

/** Next whole-number id for a collection; never reuses ids, including migrated ones and their gaps. */
export async function nextId(/** @type {'customers' | 'bookings' | 'adminUsers'} */ collection, /** @type {import('mongodb').ClientSession | undefined} */ session) {
  const { db } = await connect();
  return nextValue(session, collection, async () => {
    const top = await db.collection(collection).find({}, { session }).sort({ _id: -1 }).limit(1).next();
    return top ? Number(top._id) : 0;
  });
}

/** Next booking number for the year, e.g. PPB-2026-0007. */
export async function nextBookingNumber(/** @type {number} */ year, /** @type {import('mongodb').ClientSession | undefined} */ session) {
  const { bookings } = await collections();
  const prefix = `PPB-${year}-`;
  const n = await nextValue(session, `bookingNumber:${year}`, async () => {
    const last = await bookings.find({ bookingNumber: { $regex: `^${prefix}` } }, { session }).sort({ bookingNumber: -1 }).limit(1).next();
    const parsed = last ? Number(last.bookingNumber.slice(prefix.length)) : 0;
    return Number.isInteger(parsed) ? parsed : 0;
  });
  return prefix + String(n).padStart(4, '0');
}

/** A random key kept in the database (signs the login and CSRF cookies), created on first use. */
export async function appSecret(/** @type {string} */ name) {
  const { secrets } = await collections();
  await secrets.updateOne({ _id: name }, { $setOnInsert: { key: randomBytes(32).toString('base64') } }, { upsert: true });
  const doc = await secrets.findOne({ _id: name });
  return Buffer.from(/** @type {{ key: string }} */ (doc).key, 'base64');
}

// ---------------- Collections, validation rules and indexes (Data/MongoSchema.cs) ----------------

const VALIDATORS = {
  adminUsers: { $jsonSchema: { bsonType: 'object',
    required: ['_id', 'fullName', 'username', 'email', 'passwordHash', 'isActive', 'createdDate'],
    properties: {
      _id: { bsonType: 'int' },
      fullName: { bsonType: 'string', minLength: 1, maxLength: 100 },
      username: { bsonType: 'string', minLength: 1, maxLength: 50 },
      email: { bsonType: 'string', minLength: 1, maxLength: 100 },
      passwordHash: { bsonType: 'string', minLength: 1, maxLength: 500 },
      isActive: { bsonType: 'bool' },
      createdDate: { bsonType: 'date' },
      lastLoginDate: { bsonType: 'date' } } } },
  customers: { $jsonSchema: { bsonType: 'object',
    required: ['_id', 'customerName', 'mobileNumber', 'createdDate', 'rowVersion'],
    properties: {
      _id: { bsonType: 'int' },
      customerName: { bsonType: 'string', minLength: 1, maxLength: 100 },
      mobileNumber: { bsonType: 'string', minLength: 1, maxLength: 15 },
      email: { bsonType: 'string', maxLength: 100 },
      address: { bsonType: 'string', maxLength: 250 },
      city: { bsonType: 'string', maxLength: 50 },
      createdDate: { bsonType: 'date' },
      modifiedDate: { bsonType: 'date' },
      rowVersion: { bsonType: 'int' } } } },
  bookings: { $and: [
    { $jsonSchema: { bsonType: 'object',
      required: ['_id', 'bookingNumber', 'customerId', 'eventName', 'startDateTime', 'endDateTime',
        'totalAmount', 'advanceAmount', 'remainingAmount', 'status', 'createdDate'],
      properties: {
        _id: { bsonType: 'int' },
        bookingNumber: { bsonType: 'string', minLength: 1, maxLength: 20 },
        customerId: { bsonType: 'int' },
        eventName: { bsonType: 'string', minLength: 1, maxLength: 100 },
        startDateTime: { bsonType: 'date' },
        endDateTime: { bsonType: 'date' },
        totalAmount: { bsonType: 'decimal' },
        advanceAmount: { bsonType: 'decimal' },
        remainingAmount: { bsonType: 'decimal' },
        status: { enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled'] },
        notes: { bsonType: 'string', maxLength: 500 },
        createdDate: { bsonType: 'date' },
        modifiedDate: { bsonType: 'date' } } } },
    { $expr: { $gt: ['$endDateTime', '$startDateTime'] } },
    { $expr: { $and: [{ $gte: ['$totalAmount', 0] }, { $gte: ['$advanceAmount', 0] }, { $lte: ['$advanceAmount', '$totalAmount'] }] } },
  ] },
};

/**
 * Creates missing collections (with the case-insensitive collation and validation rules) and indexes, and the
 * first admin when there is none. Safe to run on every cold start; existing data is never changed.
 * @param {import('mongodb').Db} db
 */
async function ensureSchema(db) {
  const existing = new Map((await db.listCollections({}, { nameOnly: false }).toArray()).map((c) => [c.name, /** @type {any} */ (c)]));
  for (const [name, validator] of Object.entries(VALIDATORS)) {
    if (!existing.has(name)) {
      await db.createCollection(name, { collation: CASE_INSENSITIVE, validator, validationLevel: 'strict', validationAction: 'error' })
        .catch((e) => { if (e?.codeName !== 'NamespaceExists') throw e; });
    } else {
      const collation = existing.get(name).options?.collation;
      if (!collation || collation.strength !== 2 || collation.locale !== 'en')
        throw new Error(`MongoDB collection '${name}' exists without the case-insensitive collation { locale: 'en', strength: 2 }.`);
    }
  }
  for (const name of ['counters', 'locks', 'meta', 'appSecrets'])
    if (!existing.has(name)) await db.createCollection(name).catch((e) => { if (e?.codeName !== 'NamespaceExists') throw e; });

  await db.collection('adminUsers').createIndexes([
    { key: { username: 1 }, name: 'ux_username', unique: true },
    { key: { email: 1 }, name: 'ux_email', unique: true }]);
  await db.collection('customers').createIndexes([
    { key: { mobileNumber: 1 }, name: 'ux_mobileNumber', unique: true },
    { key: { customerName: 1 }, name: 'ix_customerName' }]);
  await db.collection('bookings').createIndexes([
    { key: { bookingNumber: 1 }, name: 'ux_bookingNumber', unique: true },
    { key: { customerId: 1, startDateTime: -1 }, name: 'ix_customerId_startDateTime' },
    { key: { startDateTime: 1, endDateTime: 1, status: 1 }, name: 'ix_period_status' },
    { key: { createdDate: -1 }, name: 'ix_createdDate' }]);
  await db.collection('locks').updateOne({ _id: /** @type {any} */ ('plot') }, { $setOnInsert: { v: 0 } }, { upsert: true });
  await db.collection('meta').updateOne({ _id: /** @type {any} */ ('schema') }, { $set: { version: 1 }, $setOnInsert: { createdAt: now() } }, { upsert: true });

  // First admin (only when there is none; a migrated database keeps its admin and password).
  const admins = db.collection('adminUsers');
  if (!(await admins.findOne({}))) {
    const counters = /** @type {import('mongodb').Collection<{ _id: string, seq: number }>} */ (db.collection('counters'));
    await counters.updateOne({ _id: 'adminUsers' }, { $max: { seq: 0 } }, { upsert: true });
    const id = /** @type {{ seq: number }} */ (await counters.findOneAndUpdate({ _id: 'adminUsers' }, { $inc: { seq: 1 } }, { returnDocument: 'after' })).seq;
    await admins.insertOne(/** @type {any} */ ({
      _id: id,
      fullName: process.env.ADMIN_FULL_NAME || 'Administrator',
      username: process.env.ADMIN_USERNAME || 'admin',
      email: process.env.ADMIN_EMAIL || 'admin@partyplot.local',
      passwordHash: await hashPassword(process.env.ADMIN_PASSWORD || 'Admin@123'),
      isActive: true,
      createdDate: now(),
    })).catch((e) => { if (e?.code !== 11000) throw e; });
  }
}
