// @ts-check
/**
 * Expense management (docs/FINANCE_DESIGN.md §2.3, §2.4): categories, and entries that are either a Debit
 * (money out: expenses) or a Credit (money in: other income). Deleting an entry is a soft delete, so the
 * history stays; every create / edit / delete is written to the audit log in the same transaction.
 */
import { randomUUID } from 'node:crypto';
import { audit, history } from './audit.js';
import { collections, inTransaction, nextId, nextNumber } from './db.js';
import { addDays, now, parseDate, toDateJson, toJson, today } from './dates.js';
import { conflict, notFound, validationProblem, ValidationErrors } from './http.js';
import { PAYMENT_MODES, pickKey, toDecimal128, toPaise, toRupees } from './model.js';
import { containsRegex } from './query.js';

export const TRANSACTION_TYPES = /** @type {Record<string, string>} */ ({ Debit: 'Debit', Credit: 'Credit' });
const MAX_PAISE = 99_999_999_900;

// ---------------- Categories ----------------

const categoryDto = (/** @type {any} */ c, /** @type {number} */ used = 0) => ({
  id: c._id, name: c.name, defaultType: c.defaultType, isActive: c.isActive, entryCount: used,
  createdDate: toJson(c.createdDate), createdBy: c.createdBy, modifiedDate: toJson(c.modifiedDate), modifiedBy: c.modifiedBy ?? null,
});

/** GET /api/expense-categories : all categories with how many entries use each. */
export async function categories() {
  const { expenseCategories, financeEntries } = await collections();
  const counts = new Map((await financeEntries.aggregate([{ $match: { isDeleted: { $ne: true } } }, { $group: { _id: '$categoryId', n: { $sum: 1 } } }]).toArray())
    .map((r) => [r._id, r.n]));
  return (await expenseCategories.find({}).sort({ name: 1, _id: 1 }).toArray()).map((c) => categoryDto(c, counts.get(c._id) ?? 0));
}

function readCategory(/** @type {any} */ body) {
  const errors = new ValidationErrors();
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) errors.add('Name', 'Please enter the category name.');
  else if (name.length > 60) errors.add('Name', 'The category name can be at most 60 characters.');
  const defaultType = pickKey(TRANSACTION_TYPES, body.defaultType ?? 'Debit');
  if (!defaultType) errors.add('DefaultType', 'Please choose Debit or Credit.');
  if (!errors.isValid) throw validationProblem(errors.items);
  return { name, defaultType: /** @type {string} */ (defaultType), isActive: body.isActive !== false };
}

const duplicateName = (/** @type {string} */ name) => validationProblem({ Name: [`A category named "${name}" already exists.`] });

/** POST /api/expense-categories */
export async function createCategory(/** @type {any} */ body, /** @type {string} */ user) {
  const v = readCategory(body);
  return inTransaction(async (session) => {
    const { expenseCategories } = await collections();
    if (await expenseCategories.findOne({ name: v.name }, { session })) throw duplicateName(v.name);   // case-insensitive collation
    const doc = { _id: await nextId('expenseCategories', session), ...v, createdDate: now(), createdBy: user };
    await expenseCategories.insertOne(doc, { session });
    await audit(session, { by: user, action: 'Create', entity: 'Category', entityId: doc._id, after: doc });
    return { data: categoryDto(doc), message: `Category "${doc.name}" added.` };
  }).catch((e) => { throw e?.code === 11000 ? duplicateName(v.name) : e; });
}

/** PUT /api/expense-categories/5 : rename, change the default type, activate or deactivate. */
export async function updateCategory(/** @type {number} */ id, /** @type {any} */ body, /** @type {string} */ user) {
  const v = readCategory(body);
  return inTransaction(async (session) => {
    const { expenseCategories } = await collections();
    const before = await expenseCategories.findOne({ _id: id }, { session });
    if (!before) throw notFound();
    if (await expenseCategories.findOne({ name: v.name, _id: { $ne: id } }, { session })) throw duplicateName(v.name);
    const after = { ...before, ...v, modifiedDate: now(), modifiedBy: user };
    await expenseCategories.replaceOne({ _id: id }, after, { session });
    await audit(session, { by: user, action: 'Update', entity: 'Category', entityId: id, before, after });
    return { data: categoryDto(after), message: `Category "${after.name}" saved.` };
  }).catch((e) => { throw e?.code === 11000 ? duplicateName(v.name) : e; });
}

/** DELETE /api/expense-categories/5 : only when no entry uses it (otherwise deactivate it). */
export function deleteCategory(/** @type {number} */ id, /** @type {string} */ user) {
  return inTransaction(async (session) => {
    const { expenseCategories, financeEntries } = await collections();
    const before = await expenseCategories.findOne({ _id: id }, { session });
    if (!before) throw notFound();
    const used = await financeEntries.countDocuments({ categoryId: id }, { session });
    if (used > 0) throw conflict(`"${before.name}" is used by ${used} entr${used === 1 ? 'y' : 'ies'} and can't be deleted. Deactivate it instead.`);
    await expenseCategories.deleteOne({ _id: id }, { session });
    await audit(session, { by: user, action: 'Delete', entity: 'Category', entityId: id, before });
    return { data: categoryDto(before), message: `Category "${before.name}" deleted.` };
  });
}

// ---------------- Entries ----------------

/** @param {any} e @param {Map<number, any>} cats */
export const entryDto = (e, cats) => ({
  id: e._id, entryNumber: e.entryNumber, entryDate: toDateJson(e.entryDate),
  categoryId: e.categoryId, categoryName: cats.get(e.categoryId)?.name ?? '(deleted category)',
  description: e.description, amount: toRupees(toPaise(e.amount)), transactionType: e.transactionType,
  paymentMode: e.paymentMode, paymentModeText: PAYMENT_MODES[e.paymentMode] ?? e.paymentMode,
  referenceNumber: e.referenceNumber ?? null, notes: e.notes ?? null,
  isDeleted: !!e.isDeleted, deletedReason: e.deletedReason ?? null, deletedAt: toJson(e.deletedAt), deletedBy: e.deletedBy ?? null,
  createdDate: toJson(e.createdDate), createdBy: e.createdBy, modifiedDate: toJson(e.modifiedDate), modifiedBy: e.modifiedBy ?? null,
});

export async function categoryMap() {
  const { expenseCategories } = await collections();
  return new Map((await expenseCategories.find({}).toArray()).map((c) => [c._id, c]));
}

/**
 * GET /api/expenses : entries with filters and totals (debit, credit, net = credit − debit).
 * @param {{ from?: Date | null, to?: Date | null, categoryId?: number, type?: string, mode?: string, search?: string, includeDeleted?: boolean }} q
 */
export async function list(q) {
  const { financeEntries } = await collections();
  /** @type {Record<string, unknown>[]} */
  const and = [];
  if (!q.includeDeleted) and.push({ isDeleted: { $ne: true } });
  if (q.from) and.push({ entryDate: { $gte: q.from } });
  if (q.to) and.push({ entryDate: { $lt: addDays(q.to, 1) } });
  if (q.categoryId) and.push({ categoryId: q.categoryId });
  if (q.type) and.push({ transactionType: q.type });
  if (q.mode) and.push({ paymentMode: q.mode });
  if (q.search?.trim()) {
    const rx = containsRegex(q.search.trim());
    and.push({ $or: [{ description: rx }, { referenceNumber: rx }, { notes: rx }, { entryNumber: rx }] });
  }
  const rows = await financeEntries.find(and.length ? { $and: and } : {}).sort({ entryDate: -1, _id: -1 }).toArray();
  const cats = await categoryMap();
  const active = rows.filter((r) => !r.isDeleted);
  const debit = active.filter((r) => r.transactionType === 'Debit').reduce((s, r) => s + toPaise(r.amount), 0);
  const credit = active.filter((r) => r.transactionType === 'Credit').reduce((s, r) => s + toPaise(r.amount), 0);
  return {
    items: rows.map((r) => entryDto(r, cats)), count: rows.length,
    totals: { debit: toRupees(debit), credit: toRupees(credit), net: toRupees(credit - debit) },
  };
}

/** GET /api/expenses/5 : one entry with its change history. */
export async function get(/** @type {number} */ id) {
  const { financeEntries } = await collections();
  const entry = await financeEntries.findOne({ _id: id });
  if (!entry) throw notFound();
  return { entry: entryDto(entry, await categoryMap()), history: await history('FinanceEntry', id) };
}

async function readEntry(/** @type {any} */ body, /** @type {import('mongodb').ClientSession} */ session) {
  const errors = new ValidationErrors();
  const text = (/** @type {unknown} */ v) => (v == null ? '' : String(v).trim());

  const entryDate = text(body.entryDate) ? parseDate(text(body.entryDate)) : today();
  if (!entryDate) errors.add('EntryDate', 'Please enter a valid entry date.');

  const categoryId = Number(body.categoryId);
  const { expenseCategories } = await collections();
  const category = Number.isInteger(categoryId) ? await expenseCategories.findOne({ _id: categoryId }, { session }) : null;
  if (!category) errors.add('CategoryId', 'Please select the expense type.');

  const description = text(body.description);
  if (!description) errors.add('Description', 'Please enter a description.');
  else if (description.length > 200) errors.add('Description', 'The description can be at most 200 characters.');

  let amount = 0;
  if (text(body.amount) === '') errors.add('Amount', 'Please enter the amount.');
  else if (!Number.isFinite(Number(body.amount))) errors.add('Amount', 'The amount must be a number.');
  else {
    amount = Math.round(Number(body.amount) * 100);
    if (amount <= 0) errors.add('Amount', 'Amount must be greater than zero.');
    else if (amount > MAX_PAISE) errors.add('Amount', 'Amount is too large.');
  }

  const transactionType = pickKey(TRANSACTION_TYPES, body.transactionType);
  if (!transactionType) errors.add('TransactionType', 'Please choose Debit or Credit.');
  const paymentMode = pickKey(PAYMENT_MODES, body.paymentMode);
  if (!paymentMode) errors.add('PaymentMode', 'Please select the payment mode.');

  const referenceNumber = text(body.referenceNumber);
  if (referenceNumber.length > 100) errors.add('ReferenceNumber', 'The reference number can be at most 100 characters.');
  const notes = text(body.notes);
  if (notes.length > 500) errors.add('Notes', 'Notes can be at most 500 characters.');
  if (!errors.isValid) throw validationProblem(errors.items);

  return {
    entryDate: /** @type {Date} */ (entryDate), categoryId, description, amount: toDecimal128(amount),
    transactionType: /** @type {string} */ (transactionType), paymentMode: /** @type {string} */ (paymentMode),
    referenceNumber, notes, requestId: text(body.requestId).slice(0, 100) || randomUUID(),
  };
}

const withOptional = (/** @type {any} */ doc, /** @type {{ referenceNumber: string, notes: string }} */ v) => {
  if (v.referenceNumber) doc.referenceNumber = v.referenceNumber; else delete doc.referenceNumber;
  if (v.notes) doc.notes = v.notes; else delete doc.notes;
  return doc;
};

/** POST /api/expenses */
export function create(/** @type {any} */ body, /** @type {string} */ user) {
  return inTransaction(async (session) => {
    const { financeEntries } = await collections();
    const v = await readEntry(body, session);
    if (await financeEntries.findOne({ requestId: v.requestId }, { session, projection: { _id: 1 } }))
      throw conflict('This entry was already saved (the form was sent twice).');
    const doc = withOptional({
      _id: await nextId('financeEntries', session), entryNumber: await nextNumber('EXP', now().getUTCFullYear(), session),
      entryDate: v.entryDate, categoryId: v.categoryId, description: v.description, amount: v.amount,
      transactionType: v.transactionType, paymentMode: v.paymentMode, requestId: v.requestId, createdDate: now(), createdBy: user,
    }, v);
    await financeEntries.insertOne(doc, { session });
    await audit(session, { by: user, action: 'Create', entity: 'FinanceEntry', entityId: doc._id, after: doc });
    return { data: entryDto(doc, await categoryMap()), message: `${doc.transactionType === 'Debit' ? 'Expense' : 'Income'} ${doc.entryNumber} saved.` };
  }).catch((e) => { throw e?.code === 11000 ? conflict('This entry was already saved (the form was sent twice).') : e; });
}

/** PUT /api/expenses/5 */
export function update(/** @type {number} */ id, /** @type {any} */ body, /** @type {string} */ user) {
  return inTransaction(async (session) => {
    const { financeEntries } = await collections();
    const before = await financeEntries.findOne({ _id: id }, { session });
    if (!before) throw notFound();
    if (before.isDeleted) throw conflict('A deleted entry cannot be edited. Restore it first.');
    const v = await readEntry({ ...body, requestId: before.requestId }, session);
    const after = withOptional({ ...before, entryDate: v.entryDate, categoryId: v.categoryId, description: v.description, amount: v.amount,
      transactionType: v.transactionType, paymentMode: v.paymentMode, modifiedDate: now(), modifiedBy: user }, v);
    await financeEntries.replaceOne({ _id: id }, after, { session });
    await audit(session, { by: user, action: 'Update', entity: 'FinanceEntry', entityId: id, before, after });
    return { data: entryDto(after, await categoryMap()), message: `Entry ${after.entryNumber} updated.` };
  });
}

/** DELETE /api/expenses/5 { reason } : soft delete (kept for history, no longer counted). */
export function remove(/** @type {number} */ id, /** @type {any} */ body, /** @type {string} */ user) {
  return inTransaction(async (session) => {
    const { financeEntries } = await collections();
    const before = await financeEntries.findOne({ _id: id }, { session });
    if (!before) throw notFound();
    if (before.isDeleted) throw conflict('This entry is already deleted.');
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    const after = { ...before, isDeleted: true, deletedReason: reason || 'Deleted', deletedAt: now(), deletedBy: user };
    await financeEntries.replaceOne({ _id: id }, after, { session });
    await audit(session, { by: user, action: 'Delete', entity: 'FinanceEntry', entityId: id, before, after });
    return { data: entryDto(after, await categoryMap()), message: `Entry ${after.entryNumber} deleted. It stays in the history.` };
  });
}

/** POST /api/expenses/5/restore : undo a delete. */
export function restore(/** @type {number} */ id, /** @type {string} */ user) {
  return inTransaction(async (session) => {
    const { financeEntries } = await collections();
    const before = await financeEntries.findOne({ _id: id }, { session });
    if (!before) throw notFound();
    if (!before.isDeleted) throw conflict('This entry is not deleted.');
    const after = { ...before, modifiedDate: now(), modifiedBy: user };
    for (const f of ['isDeleted', 'deletedReason', 'deletedAt', 'deletedBy']) delete after[f];
    await financeEntries.replaceOne({ _id: id }, after, { session });
    await audit(session, { by: user, action: 'Restore', entity: 'FinanceEntry', entityId: id, before, after });
    return { data: entryDto(after, await categoryMap()), message: `Entry ${after.entryNumber} restored.` };
  });
}
