// @ts-check
/**
 * Ledger (docs/FINANCE_DESIGN.md §2.6): built on request from the payment records and finance entries, so a
 * transaction can never appear twice and every edit or void shows up at once.
 *   Booking payment (advance / collection) → Credit      Refund → Debit
 *   Finance entry Debit → Debit                          Finance entry Credit → Credit
 * Running balance = previous balance + credit − debit. Voided payments and deleted entries are left out.
 */
import { collections } from './db.js';
import { addDays, toDateJson, toJson } from './dates.js';
import { PAYMENT_MODES, toPaise, toRupees } from './model.js';
import { withCustomers } from './query.js';
import { categoryMap } from './expenses.js';

/** Ledger categories besides the expense categories. */
export const BOOKING_PAYMENT = 'booking-payment';
export const BOOKING_REFUND = 'booking-refund';

/**
 * @typedef {{ from?: Date | null, to?: Date | null, category?: string, type?: string, customerId?: number, bookingId?: number }} LedgerQuery
 * @typedef {{ date: Date, created: Date, number: string, description: string, category: string, categoryKey: string,
 *   debit: number, credit: number, source: 'Payment' | 'Refund' | 'Entry', sourceId: number, bookingId: number | null,
 *   bookingNumber: string | null, customerId: number | null, customerName: string | null, paymentMode: string, receivedBy: string | null }} Txn
 */

/**
 * All transactions matching the filters (date range applied when given), oldest first.
 * @param {LedgerQuery} q @returns {Promise<Txn[]>}
 */
export async function transactions(q) {
  const { payments, financeEntries, bookings } = await collections();
  /** @type {Txn[]} */
  const out = [];
  const onlyBookingMoney = q.customerId != null || q.bookingId != null;
  const wantPayments = !q.category || q.category === BOOKING_PAYMENT || q.category === BOOKING_REFUND;
  const wantEntries = !onlyBookingMoney && (!q.category || /^\d+$/.test(q.category));

  if (wantPayments) {
    /** @type {Record<string, unknown>} */
    const filter = { isVoided: { $ne: true } };
    if (q.from || q.to) filter.paymentDate = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lt: addDays(q.to, 1) } : {}) };
    if (q.category === BOOKING_PAYMENT) filter.kind = { $in: ['Advance', 'Collection'] };
    if (q.category === BOOKING_REFUND) filter.kind = 'Refund';
    if (q.type === 'Credit') filter.kind = q.category === BOOKING_REFUND ? '__none__' : { $in: ['Advance', 'Collection'] };
    if (q.type === 'Debit') filter.kind = q.category === BOOKING_PAYMENT ? '__none__' : 'Refund';
    if (q.customerId != null) filter.customerId = q.customerId;
    if (q.bookingId != null) filter.bookingId = q.bookingId;
    const rows = await payments.find(filter).toArray();
    const bookingDocs = await withCustomers(await bookings.find({ _id: { $in: [...new Set(rows.map((p) => p.bookingId))] } }).toArray());
    const byId = new Map(bookingDocs.map((b) => [b._id, b]));
    for (const p of rows) {
      const b = byId.get(p.bookingId);
      const amount = toPaise(p.amount);
      const isRefund = p.kind === 'Refund';
      const who = b?.customer?.customerName ?? '';
      out.push({
        date: p.paymentDate, created: p.createdDate, number: p.receiptNumber,
        description: `${isRefund ? 'Refund' : p.kind === 'Advance' ? 'Advance received' : 'Payment received'} – ${b?.bookingNumber ?? ''}${who ? ` (${who})` : ''}`
          + `${p.receivedBy ? `, ${isRefund ? 'paid out by' : 'by'} ${p.receivedBy}` : ''}`,
        category: isRefund ? 'Booking Refund' : 'Booking Payment', categoryKey: isRefund ? BOOKING_REFUND : BOOKING_PAYMENT,
        debit: isRefund ? amount : 0, credit: isRefund ? 0 : amount,
        source: isRefund ? 'Refund' : 'Payment', sourceId: p._id, bookingId: p.bookingId, bookingNumber: b?.bookingNumber ?? null,
        customerId: p.customerId, customerName: who || null, paymentMode: p.paymentMode, receivedBy: p.receivedBy,
      });
    }
  }

  if (wantEntries) {
    /** @type {Record<string, unknown>} */
    const filter = { isDeleted: { $ne: true } };
    if (q.from || q.to) filter.entryDate = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lt: addDays(q.to, 1) } : {}) };
    if (q.category && /^\d+$/.test(q.category)) filter.categoryId = Number(q.category);
    if (q.type) filter.transactionType = q.type;
    const cats = await categoryMap();
    for (const e of await financeEntries.find(filter).toArray()) {
      const amount = toPaise(e.amount);
      out.push({
        date: e.entryDate, created: e.createdDate, number: e.entryNumber, description: e.description,
        category: cats.get(e.categoryId)?.name ?? '(deleted category)', categoryKey: String(e.categoryId),
        debit: e.transactionType === 'Debit' ? amount : 0, credit: e.transactionType === 'Credit' ? amount : 0,
        source: 'Entry', sourceId: e._id, bookingId: null, bookingNumber: null, customerId: null, customerName: null,
        paymentMode: e.paymentMode, receivedBy: null,
      });
    }
  }

  return out.sort((a, b) => a.date.getTime() - b.date.getTime() || a.created.getTime() - b.created.getTime() || a.number.localeCompare(b.number));
}

/** Sum of credit − debit (paise) of everything before `from` with the same filters. */
async function openingBalance(/** @type {LedgerQuery} */ q) {
  if (!q.from) return 0;
  const before = await transactions({ ...q, from: null, to: addDays(q.from, -1) });
  return before.reduce((s, t) => s + t.credit - t.debit, 0);
}

/** GET /api/ledger : opening balance, rows with running balance, totals and closing balance. */
export async function ledger(/** @type {LedgerQuery} */ q) {
  const opening = await openingBalance(q);
  let balance = opening;
  const rows = (await transactions(q)).map((t) => {
    balance += t.credit - t.debit;
    return {
      date: toDateJson(t.date), number: t.number, description: t.description, category: t.category, categoryKey: t.categoryKey,
      debit: toRupees(t.debit), credit: toRupees(t.credit), balance: toRupees(balance),
      source: t.source, sourceId: t.sourceId, bookingId: t.bookingId, bookingNumber: t.bookingNumber,
      customerId: t.customerId, customerName: t.customerName,
      paymentMode: PAYMENT_MODES[t.paymentMode] ?? t.paymentMode, receivedBy: t.receivedBy,
    };
  });
  const totalDebit = rows.reduce((s, r) => s + Math.round(r.debit * 100), 0);
  const totalCredit = rows.reduce((s, r) => s + Math.round(r.credit * 100), 0);
  return {
    openingBalance: toRupees(opening), rows, totalDebit: toRupees(totalDebit), totalCredit: toRupees(totalCredit),
    closingBalance: toRupees(opening + totalCredit - totalDebit), generatedAt: toJson(new Date()),
  };
}

/** Choices for the ledger's category filter. */
export async function categoryOptions() {
  const cats = await categoryMap();
  return [
    { value: BOOKING_PAYMENT, label: 'Booking Payment' }, { value: BOOKING_REFUND, label: 'Booking Refund' },
    ...[...cats.values()].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: String(c._id), label: c.name })),
  ];
}
