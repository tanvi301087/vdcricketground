// @ts-check
/**
 * Financial reports (docs/FINANCE_DESIGN.md §3): expense, booking payment, pending payment and profit & loss.
 * Every report is one generic structure (summary + sections of rows) that the screen, the Excel export and
 * the PDF export all use, so the three always show the same numbers. Money rules:
 *   payments received = advance + collections − refunds, by payment date (cash)
 *   pending           = what non-cancelled bookings still owe (never counted as cash)
 *   net cash flow     = total credits − total debits
 */
import { collections } from './db.js';
import { addDays, dateOnly, fmtDate, toDateJson, today, ymd } from './dates.js';
import { categoryMap } from './expenses.js';
import { BOOKING_PAYMENT, BOOKING_REFUND, transactions } from './ledger.js';
import { GROUND_TYPES, PAYMENT_MODES, PAYMENT_STATUS, toPaise, toRupees } from './model.js';
import { pending } from './payments.js';
import { overlapping, withCustomers } from './query.js';

export const FINANCE_REPORTS = /** @type {Record<string, string>} */ ({
  expenses: 'Expense Report',
  collections: 'Booking Payment Report',
  pending: 'Pending Payment Report',
  pnl: 'Profit & Loss Summary',
});

/**
 * @typedef {{ key: string, label: string, type?: 'text' | 'money' | 'number' | 'date' }} Column
 * @typedef {{ title: string, columns: Column[], rows: Record<string, unknown>[], totals?: Record<string, unknown> }} Section
 * @typedef {{ label: string, value: number | string, type?: 'money' | 'number' | 'text', tone?: 'credit' | 'debit' | 'net' }} Summary
 * @typedef {{ type?: string, from?: Date | null, to?: Date | null, categoryId?: string, groundType?: string,
 *   receivedBy?: string, mode?: string, transactionType?: string, paymentStatus?: string, search?: string }} FinanceFilter
 */

const rupees = (/** @type {number} */ paise) => toRupees(paise);
const sumBy = (/** @type {any[]} */ list, /** @type {(x: any) => number} */ f) => list.reduce((s, x) => s + f(x), 0);

/** Default period: the current month. */
function period(/** @type {FinanceFilter} */ f) {
  const t = today();
  let from = f.from ? dateOnly(f.from) : ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
  let to = f.to ? dateOnly(f.to) : addDays(ymd(t.getUTCFullYear(), t.getUTCMonth() + 2, 1), -1);
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

/** Groups items by a key in first-seen order. @template T @param {T[]} list @param {(x: T) => string} key */
function group(list, key) {
  /** @type {Map<string, T[]>} */
  const map = new Map();
  for (const x of list) (map.get(key(x)) ?? map.set(key(x), []).get(key(x)))?.push(x);
  return map;
}

/** Builds one report. @param {FinanceFilter} input */
export async function build(input) {
  const type = input.type && input.type in FINANCE_REPORTS ? input.type : 'pnl';
  const { from, to } = period(input);
  const f = { ...input, type, from, to };
  const report = type === 'expenses' ? await expenseReport(f)
    : type === 'collections' ? await collectionReport(f)
      : type === 'pending' ? await pendingReport({ ...input, type })   // all open bookings unless dates are given
        : await profitAndLoss(f);
  return {
    type, title: FINANCE_REPORTS[type],
    periodText: type === 'pending'
      ? (input.from || input.to ? `Events ${input.from ? 'from ' + fmtDate(dateOnly(input.from)) : ''} ${input.to ? 'to ' + fmtDate(dateOnly(input.to)) : ''}`.replace(/\s+/g, ' ').trim() : 'All open bookings')
      : `${fmtDate(from)} to ${fmtDate(to)}`,
    filter: {
      type,
      fromDate: type === 'pending' && !input.from ? null : toDateJson(from),
      toDate: type === 'pending' && !input.to ? null : toDateJson(to),
      categoryId: f.categoryId ?? null, groundType: f.groundType ?? null,
      receivedBy: f.receivedBy ?? null, mode: f.mode ?? null, transactionType: f.transactionType ?? null, paymentStatus: f.paymentStatus ?? null,
    },
    ...report,
  };
}

// ---------------- A. Expense report ----------------

async function expenseReport(/** @type {Required<Pick<FinanceFilter, 'from' | 'to'>> & FinanceFilter} */ f) {
  const { financeEntries } = await collections();
  /** @type {Record<string, unknown>} */
  const filter = { isDeleted: { $ne: true }, entryDate: { $gte: f.from, $lt: addDays(/** @type {Date} */ (f.to), 1) } };
  if (f.categoryId) filter.categoryId = Number(f.categoryId);
  if (f.transactionType) filter.transactionType = f.transactionType;
  if (f.mode) filter.paymentMode = f.mode;
  const rows = await financeEntries.find(filter).sort({ entryDate: 1, _id: 1 }).toArray();
  const cats = await categoryMap();
  const debitOf = (/** @type {any} */ e) => (e.transactionType === 'Debit' ? toPaise(e.amount) : 0);
  const creditOf = (/** @type {any} */ e) => (e.transactionType === 'Credit' ? toPaise(e.amount) : 0);
  const debit = sumBy(rows, debitOf);
  const credit = sumBy(rows, creditOf);

  const byCategory = [...group(rows, (e) => String(e.categoryId)).entries()].map(([id, list]) => ({
    category: cats.get(Number(id))?.name ?? '(deleted category)', entries: list.length,
    debit: rupees(sumBy(list, debitOf)), credit: rupees(sumBy(list, creditOf)), net: rupees(sumBy(list, creditOf) - sumBy(list, debitOf)),
  })).sort((a, b) => b.debit - a.debit || b.credit - a.credit);
  const byDate = [...group(rows, (e) => toDateJson(e.entryDate)).entries()].map(([date, list]) => ({
    date, entries: list.length, debit: rupees(sumBy(list, debitOf)), credit: rupees(sumBy(list, creditOf)),
    net: rupees(sumBy(list, creditOf) - sumBy(list, debitOf)),
  }));
  const moneyCols = /** @type {Column[]} */ ([{ key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }, { key: 'net', label: 'Net', type: 'money' }]);
  const totals = { entries: rows.length, debit: rupees(debit), credit: rupees(credit), net: rupees(credit - debit) };
  return {
    summary: /** @type {Summary[]} */ ([
      { label: 'Total debit (expenses)', value: rupees(debit), type: 'money', tone: 'debit' },
      { label: 'Total credit (other income)', value: rupees(credit), type: 'money', tone: 'credit' },
      { label: 'Net (credit − debit)', value: rupees(credit - debit), type: 'money', tone: 'net' },
      { label: 'Entries', value: rows.length, type: 'number' },
    ]),
    sections: /** @type {Section[]} */ ([
      { title: 'Category-wise', columns: [{ key: 'category', label: 'Category' }, { key: 'entries', label: 'Entries', type: 'number' }, ...moneyCols], rows: byCategory, totals: { category: 'Total', ...totals } },
      { title: 'Date-wise', columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'entries', label: 'Entries', type: 'number' }, ...moneyCols], rows: byDate, totals: { date: 'Total', ...totals } },
      {
        title: 'Entries',
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'number', label: 'Entry No.' }, { key: 'category', label: 'Category' },
          { key: 'description', label: 'Description' }, { key: 'mode', label: 'Mode' }, { key: 'reference', label: 'Reference' },
          { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }],
        rows: rows.map((e) => ({
          date: toDateJson(e.entryDate), number: e.entryNumber, category: cats.get(e.categoryId)?.name ?? '', description: e.description,
          mode: PAYMENT_MODES[e.paymentMode] ?? e.paymentMode, reference: e.referenceNumber ?? '', debit: rupees(debitOf(e)), credit: rupees(creditOf(e)),
        })),
        totals: { date: 'Total', debit: rupees(debit), credit: rupees(credit) },
      },
    ]),
  };
}

// ---------------- B. Booking payment report ----------------

async function collectionReport(/** @type {Required<Pick<FinanceFilter, 'from' | 'to'>> & FinanceFilter} */ f) {
  const { payments, bookings } = await collections();
  const end = addDays(/** @type {Date} */ (f.to), 1);
  /** @type {Record<string, unknown>} */
  const pFilter = { isVoided: { $ne: true }, paymentDate: { $gte: f.from, $lt: end } };
  if (f.mode) pFilter.paymentMode = f.mode;
  if (f.receivedBy?.trim()) pFilter.receivedBy = f.receivedBy.trim();
  let list = await payments.find(pFilter).sort({ paymentDate: 1, _id: 1 }).toArray();
  const bookingIds = [...new Set(list.map((p) => p.bookingId))];
  const payBookings = new Map((await withCustomers(await bookings.find({ _id: { $in: bookingIds } }).toArray())).map((b) => [b._id, b]));
  if (f.groundType) list = list.filter((p) => payBookings.get(p.bookingId)?.groundType === f.groundType);

  const signed = (/** @type {any} */ p) => (p.kind === 'Refund' ? -1 : 1) * toPaise(p.amount);
  const collected = sumBy(list.filter((p) => p.kind !== 'Refund'), (p) => toPaise(p.amount));
  const refunds = sumBy(list.filter((p) => p.kind === 'Refund'), (p) => toPaise(p.amount));

  // Bookings whose event takes place in the period (not cancelled): amounts agreed, received and still pending.
  /** @type {Record<string, unknown>} */
  const bFilter = { ...overlapping(/** @type {Date} */ (f.from), end), status: { $ne: 'Cancelled' } };
  if (f.groundType) bFilter.groundType = f.groundType;
  const periodBookings = await bookings.find(bFilter).toArray();
  const bookingTotal = sumBy(periodBookings, (b) => toPaise(b.totalAmount));
  const bookingReceived = sumBy(periodBookings, (b) => toPaise(b.advanceAmount));
  const bookingPending = sumBy(periodBookings, (b) => toPaise(b.remainingAmount));

  const rowsBy = (/** @type {Map<string, any[]>} */ m, /** @type {string} */ keyName) => [...m.entries()].map(([k, ps]) => ({
    [keyName]: k, payments: ps.length,
    collected: rupees(sumBy(ps.filter((p) => p.kind !== 'Refund'), (p) => toPaise(p.amount))),
    refunds: rupees(sumBy(ps.filter((p) => p.kind === 'Refund'), (p) => toPaise(p.amount))),
    net: rupees(sumBy(ps, signed)),
  }));
  const payCols = /** @type {Column[]} */ ([{ key: 'payments', label: 'Payments', type: 'number' }, { key: 'collected', label: 'Collected', type: 'money' },
    { key: 'refunds', label: 'Refunds', type: 'money' }, { key: 'net', label: 'Net received', type: 'money' }]);
  const payTotals = { payments: list.length, collected: rupees(collected), refunds: rupees(refunds), net: rupees(collected - refunds) };

  const groundRows = Object.entries(GROUND_TYPES).map(([key, label]) => {
    const g = periodBookings.filter((b) => (b.groundType ?? 'FullGround') === key);
    return {
      ground: label, bookings: g.length, total: rupees(sumBy(g, (b) => toPaise(b.totalAmount))),
      received: rupees(sumBy(g, (b) => toPaise(b.advanceAmount))), pending: rupees(sumBy(g, (b) => toPaise(b.remainingAmount))),
    };
  }).filter((r) => !f.groundType || r.ground === GROUND_TYPES[/** @type {string} */ (f.groundType)]);

  return {
    summary: /** @type {Summary[]} */ ([
      { label: 'Total booking amount (events in period)', value: rupees(bookingTotal), type: 'money' },
      { label: 'Received on those bookings', value: rupees(bookingReceived), type: 'money', tone: 'credit' },
      { label: 'Pending on those bookings', value: rupees(bookingPending), type: 'money', tone: 'debit' },
      { label: 'Payments collected in period', value: rupees(collected), type: 'money', tone: 'credit' },
      { label: 'Refunds in period', value: rupees(refunds), type: 'money', tone: 'debit' },
      { label: 'Net received in period', value: rupees(collected - refunds), type: 'money', tone: 'net' },
    ]),
    sections: /** @type {Section[]} */ ([
      { title: 'Payment receiver-wise collection', columns: [{ key: 'receivedBy', label: 'Received by' }, ...payCols],
        rows: rowsBy(group(list, (p) => p.receivedBy), 'receivedBy').sort((a, b) => b.net - a.net), totals: { receivedBy: 'Total', ...payTotals } },
      { title: 'Date-wise collection', columns: [{ key: 'date', label: 'Date', type: 'date' }, ...payCols],
        rows: rowsBy(group(list, (p) => toDateJson(p.paymentDate)), 'date'), totals: { date: 'Total', ...payTotals } },
      { title: 'Ground-wise bookings (events in period)',
        columns: [{ key: 'ground', label: 'Ground' }, { key: 'bookings', label: 'Bookings', type: 'number' }, { key: 'total', label: 'Booking amount', type: 'money' },
          { key: 'received', label: 'Received', type: 'money' }, { key: 'pending', label: 'Pending', type: 'money' }],
        rows: groundRows,
        totals: { ground: 'Total', bookings: periodBookings.length, total: rupees(bookingTotal), received: rupees(bookingReceived), pending: rupees(bookingPending) } },
      { title: 'Payments',
        columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'receipt', label: 'Receipt' }, { key: 'booking', label: 'Booking' },
          { key: 'customer', label: 'Customer' }, { key: 'ground', label: 'Ground' }, { key: 'kind', label: 'Type' }, { key: 'mode', label: 'Mode' },
          { key: 'reference', label: 'Reference' }, { key: 'receivedBy', label: 'Received by' }, { key: 'amount', label: 'Amount', type: 'money' }],
        rows: list.map((p) => {
          const b = payBookings.get(p.bookingId);
          return {
            date: toDateJson(p.paymentDate), receipt: p.receiptNumber, booking: b?.bookingNumber ?? '', customer: b?.customer?.customerName ?? '',
            ground: GROUND_TYPES[b?.groundType ?? 'FullGround'], kind: p.kind, mode: PAYMENT_MODES[p.paymentMode] ?? p.paymentMode,
            reference: p.referenceNumber ?? '', receivedBy: p.receivedBy, amount: rupees(signed(p)),
          };
        }),
        totals: { date: 'Net total', amount: rupees(collected - refunds) } },
    ]),
  };
}

// ---------------- C. Pending payment report ----------------

async function pendingReport(/** @type {FinanceFilter} */ f) {
  const data = await pending({
    search: f.search, groundType: f.groundType, paymentStatus: f.paymentStatus, from: f.from ?? null, to: f.to ?? null,
  });
  return {
    summary: /** @type {Summary[]} */ ([
      { label: 'Bookings with a balance', value: data.count, type: 'number' },
      { label: 'Booking amount', value: data.totals.totalAmount, type: 'money' },
      { label: 'Received', value: data.totals.receivedAmount, type: 'money', tone: 'credit' },
      { label: 'Pending', value: data.totals.pendingAmount, type: 'money', tone: 'debit' },
    ]),
    sections: /** @type {Section[]} */ ([{
      title: 'Pending payments',
      columns: [{ key: 'customer', label: 'Customer' }, { key: 'mobile', label: 'Mobile' }, { key: 'booking', label: 'Booking No.' },
        { key: 'eventDate', label: 'Event date', type: 'date' }, { key: 'ground', label: 'Ground' }, { key: 'total', label: 'Booking amount', type: 'money' },
        { key: 'received', label: 'Received', type: 'money' }, { key: 'pending', label: 'Pending', type: 'money' }, { key: 'status', label: 'Payment status' }],
      rows: data.items.map((r) => ({
        customer: r.customerName, mobile: r.mobileNumber, booking: r.bookingNumber, eventDate: (r.eventDate ?? '').slice(0, 10), ground: r.groundTypeText,
        total: r.totalAmount, received: r.receivedAmount, pending: r.pendingAmount, status: r.paymentStatusText, bookingId: r.bookingId,
      })),
      totals: { customer: 'Total', total: data.totals.totalAmount, received: data.totals.receivedAmount, pending: data.totals.pendingAmount },
    }]),
  };
}

// ---------------- D. Profit & loss summary ----------------

async function profitAndLoss(/** @type {Required<Pick<FinanceFilter, 'from' | 'to'>> & FinanceFilter} */ f) {
  const txns = await transactions({ from: f.from, to: f.to });
  const credits = txns.filter((t) => t.credit > 0);
  const debits = txns.filter((t) => t.debit > 0);
  const bookingIncome = sumBy(credits.filter((t) => t.categoryKey === BOOKING_PAYMENT), (t) => t.credit);
  const otherCredits = sumBy(credits.filter((t) => t.categoryKey !== BOOKING_PAYMENT), (t) => t.credit);
  const refunds = sumBy(debits.filter((t) => t.categoryKey === BOOKING_REFUND), (t) => t.debit);
  const expenses = sumBy(debits.filter((t) => t.categoryKey !== BOOKING_REFUND), (t) => t.debit);
  const totalCredits = bookingIncome + otherCredits;
  const totalDebits = refunds + expenses;

  const lines = (/** @type {typeof txns} */ list, /** @type {'credit' | 'debit'} */ side) =>
    [...group(list, (t) => t.category).entries()].map(([category, ts]) => ({ category, transactions: ts.length, amount: rupees(sumBy(ts, (t) => t[side])) }))
      .sort((a, b) => b.amount - a.amount);
  const cols = /** @type {Column[]} */ ([{ key: 'category', label: 'Category' }, { key: 'transactions', label: 'Transactions', type: 'number' }, { key: 'amount', label: 'Amount', type: 'money' }]);
  return {
    summary: /** @type {Summary[]} */ ([
      { label: 'Booking income received', value: rupees(bookingIncome), type: 'money', tone: 'credit' },
      { label: 'Other credits', value: rupees(otherCredits), type: 'money', tone: 'credit' },
      { label: 'Total expenses', value: rupees(expenses), type: 'money', tone: 'debit' },
      { label: 'Refunds paid', value: rupees(refunds), type: 'money', tone: 'debit' },
      { label: 'Net cash flow (credits − debits)', value: rupees(totalCredits - totalDebits), type: 'money', tone: 'net' },
    ]),
    sections: /** @type {Section[]} */ ([
      { title: 'Credits (money in)', columns: cols, rows: lines(credits, 'credit'), totals: { category: 'Total credits', transactions: credits.length, amount: rupees(totalCredits) } },
      { title: 'Debits (money out)', columns: cols, rows: lines(debits, 'debit'), totals: { category: 'Total debits', transactions: debits.length, amount: rupees(totalDebits) } },
      { title: 'Net cash flow', columns: [{ key: 'item', label: '' }, { key: 'amount', label: 'Amount', type: 'money' }], rows: [
        { item: 'Total credits', amount: rupees(totalCredits) }, { item: 'Total debits', amount: rupees(totalDebits) },
        { item: 'Net cash flow', amount: rupees(totalCredits - totalDebits) },
      ] },
    ]),
    note: 'Pending booking amounts are not cash and are not included. Cancelled bookings count only through refunds.',
  };
}

export { PAYMENT_STATUS };
