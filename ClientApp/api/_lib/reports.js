// @ts-check
import ExcelJS from 'exceljs';
import { collections } from './db.js';
import { addDays, addMonths, dateOnly, daysInMonth, fmtDate, fmtDateTime, now, parseDate, toDateJson, toJson, today, ymd } from './dates.js';
import { bookingDtos, numberOfDays, paymentStatus, STATUSES, toPaise, toRupees } from './model.js';
import { customerIdsMatching, overlapping, withCustomers } from './query.js';
import { withReceivers } from './payments.js';
import { GROUND_TYPES } from './model.js';

export const REPORT_TYPES = /** @type {Record<string, string>} */ ({
  daily: 'Daily Booking Report',
  monthly: 'Monthly Booking Report',
  datewise: 'Date-wise Booking Report',
  customer: 'Customer-wise Booking Report',
  status: 'Booking Status Report',
  payment: 'Payment Report',
});
export const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * @typedef {{ type?: string, fromDate?: Date | null, toDate?: Date | null, month?: string, customer?: string, status?: string, groundType?: string }} ReportFilter
 */

/** Builds a report: period rules per type, filters, totals (cancelled excluded unless filtered to Cancelled), summaries. */
export async function build(/** @type {ReportFilter} */ input) {
  const f = { ...input };
  if (!f.type || !(f.type in REPORT_TYPES)) f.type = 'daily';
  const t = today();
  /** @type {Date} */ let from;
  /** @type {Date} */ let to;

  if (f.type === 'daily') {
    from = to = dateOnly(f.fromDate ?? t);
    f.fromDate = f.toDate = from;
  } else if (f.type === 'monthly') {
    const parsed = /^\d{4}-\d{2}$/.test(f.month ?? '') ? parseDate(`${f.month}-01`) : null;
    const monthStart = parsed ?? ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
    from = monthStart;
    to = addDays(addMonths(monthStart, 1), -1);
    f.month = toDateJson(monthStart).slice(0, 7);
    f.fromDate = from;
    f.toDate = to;
  } else {
    // date-wise, customer-wise, status, payment: From/To (default: current month)
    const monthStart = ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
    from = dateOnly(f.fromDate ?? monthStart);
    to = dateOnly(f.toDate ?? ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, daysInMonth(t.getUTCFullYear(), t.getUTCMonth() + 1)));
    if (from > to) [from, to] = [to, from];
    f.fromDate = from;
    f.toDate = to;
  }

  const { bookings } = await collections();
  /** @type {Record<string, unknown>[]} */
  const and = [overlapping(from, addDays(to, 1))];   // every event taking place (even partly) in the period
  if (f.customer?.trim()) and.push({ customerId: { $in: await customerIdsMatching(f.customer.trim()) } });
  if (f.status) and.push({ status: f.status });
  if (f.groundType) and.push({ groundType: f.groundType });
  const rows = await withReceivers(await withCustomers(await bookings.find({ $and: and }).sort({ startDateTime: 1, _id: 1 }).toArray()));

  // Cancelled bookings are excluded from money totals (unless the admin asked for cancelled only).
  const excludeCancelled = f.status !== 'Cancelled';
  const counted = excludeCancelled ? rows.filter((b) => b.status !== 'Cancelled') : rows;
  const sum = (/** @type {import('./model.js').BookingDoc[]} */ list, /** @type {'totalAmount' | 'advanceAmount' | 'remainingAmount'} */ field) =>
    toRupees(list.reduce((s, b) => s + toPaise(b[field]), 0));

  /** @type {any[]} */
  let customerSummary = [];
  if (f.type === 'customer') {
    /** @type {Map<number, import('./model.js').BookingDoc[]>} */
    const groups = new Map();
    for (const b of rows) (groups.get(b.customerId) ?? groups.set(b.customerId, []).get(b.customerId))?.push(b);
    customerSummary = [...groups.values()].map((g) => {
      const active = g.filter((b) => b.status !== 'Cancelled' || !excludeCancelled);
      return {
        customerName: g[0].customer?.customerName ?? '', mobileNumber: g[0].customer?.mobileNumber ?? '',
        totalBookings: g.filter((b) => b.status !== 'Cancelled').length,
        cancelledBookings: g.filter((b) => b.status === 'Cancelled').length,
        totalAmount: sum(active, 'totalAmount'), advanceAmount: sum(active, 'advanceAmount'), remainingAmount: sum(active, 'remainingAmount'),
      };
    }).sort((a, b) => b.totalAmount - a.totalAmount);
  }

  /** @type {any[]} */
  let statusSummary = [];
  if (f.type === 'status') {
    statusSummary = STATUSES.map((status) => {
      const g = rows.filter((b) => b.status === status);
      return { status, count: g.length, totalAmount: sum(g, 'totalAmount'), advanceAmount: sum(g, 'advanceAmount'), remainingAmount: sum(g, 'remainingAmount') };
    });
  }

  return {
    filter: f, from, to, rows, counted, customerSummary, statusSummary, excludeCancelled,
    title: REPORT_TYPES[f.type] ?? 'Booking Report',
    periodText: from.getTime() === to.getTime() ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}`,
    totals: { total: sum(counted, 'totalAmount'), advance: sum(counted, 'advanceAmount'), remaining: sum(counted, 'remainingAmount') },
    totalsExcludeCancelled: excludeCancelled && rows.some((b) => b.status === 'Cancelled'),
  };
}

/** GET /api/reports */
export async function report(/** @type {ReportFilter} */ filter) {
  const r = await build(filter);
  return {
    filter: {
      type: r.filter.type,
      fromDate: r.filter.fromDate ? toDateJson(r.filter.fromDate) : null,
      toDate: r.filter.toDate ? toDateJson(r.filter.toDate) : null,
      month: r.filter.month ?? null, customer: r.filter.customer ?? null, status: r.filter.status ?? null, groundType: r.filter.groundType ?? null,
    },
    title: r.title, periodText: r.periodText, generatedAt: toJson(now()),
    rows: bookingDtos(r.rows), customerSummary: r.customerSummary, statusSummary: r.statusSummary,
    countedBookings: r.counted.length, totalAmount: r.totals.total, totalAdvance: r.totals.advance, totalRemaining: r.totals.remaining,
    totalsExcludeCancelled: r.totalsExcludeCancelled,
  };
}

/** GET /api/reports/export : the same report as an .xlsx file. */
export async function exportExcel(/** @type {ReportFilter} */ filter) {
  const r = await build(filter);
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Report');
  const money = '#,##0.00';

  ws.getCell(1, 1).value = 'Party Plot Booking - ' + r.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = 'Period: ' + r.periodText +
    (filter.customer?.trim() ? ' | Customer: ' + filter.customer : '') + (filter.status ? ' | Status: ' + filter.status : '') +
    (filter.groundType ? ' | Ground: ' + GROUND_TYPES[filter.groundType] : '');
  ws.getCell(3, 1).value = 'Generated: ' + fmtDateTime(now());

  /** @param {number} startRow @param {string[]} headers @param {unknown[][]} data */
  const writeTable = (startRow, headers, data) => {
    headers.forEach((h, i) => {
      const cell = ws.getCell(startRow, i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9ECEF' } };
    });
    let row = startRow + 1;
    for (const cells of data) {
      cells.forEach((v, i) => {
        const cell = ws.getCell(row, i + 1);
        if (v instanceof Date) {
          cell.value = v;   // wall-clock date written as-is
          cell.numFmt = 'dd-mmm-yyyy hh:mm AM/PM';
        } else if (typeof v === 'object' && v && 'money' in v) {
          cell.value = /** @type {{ money: number }} */ (v).money;
          cell.numFmt = money;
        } else cell.value = /** @type {any} */ (v ?? '');
      });
      row++;
    }
    if (row === startRow + 1) ws.getCell(row++, 1).value = 'No records found.';
    return row;
  };
  const m = (/** @type {number} */ v) => ({ money: v });

  let row = 5;
  if (r.filter.type === 'customer') {
    row = writeTable(row, ['Customer Name', 'Mobile', 'Bookings', 'Cancelled', 'Total Amount', 'Advance', 'Remaining'],
      r.customerSummary.map((c) => [c.customerName, c.mobileNumber, c.totalBookings, c.cancelledBookings, m(c.totalAmount), m(c.advanceAmount), m(c.remainingAmount)]));
  } else if (r.filter.type === 'status') {
    row = writeTable(row, ['Status', 'Bookings', 'Total Amount', 'Advance', 'Remaining'],
      r.statusSummary.map((s) => [s.status, s.count, m(s.totalAmount), m(s.advanceAmount), m(s.remainingAmount)]));
  } else {
    const isPayment = r.filter.type === 'payment';
    const headers = ['Booking No.', 'Event Start', 'Event End', 'Days', 'Customer', 'Mobile', 'Event', 'Ground', 'Status', 'Total Amount', 'Received', 'Remaining', 'Received By'];
    if (isPayment) headers.push('Payment Status');
    row = writeTable(row, headers, r.rows.map((b) => {
      const total = toPaise(b.totalAmount);
      const advance = toPaise(b.advanceAmount);
      const cells = [b.bookingNumber, b.startDateTime, b.endDateTime, numberOfDays(b), b.customer?.customerName ?? '', b.customer?.mobileNumber ?? '',
        b.eventName, GROUND_TYPES[b.groundType ?? 'FullGround'], b.status, m(toRupees(total)), m(toRupees(advance)), m(toRupees(toPaise(b.remainingAmount))),
        (b.receivedBy ?? []).join(', ')];
      if (isPayment) cells.push(paymentStatus(total, advance));
      return cells;
    }));
  }

  row++;
  const totals = [['Bookings counted', r.counted.length], ['Total Booking Amount', r.totals.total], ['Total Advance Received', r.totals.advance], ['Total Remaining Amount', r.totals.remaining]];
  totals.forEach(([label, value], i) => {
    ws.getCell(row + i, 1).value = label;
    ws.getCell(row + i, 1).font = { bold: true };
    ws.getCell(row + i, 2).value = value;
    if (i > 0) ws.getCell(row + i, 2).numFmt = money;
  });
  if (r.totalsExcludeCancelled) ws.getCell(row + 4, 1).value = 'Note: totals exclude cancelled bookings.';
  ws.columns.forEach((col) => {
    let width = 10;
    col.eachCell?.({ includeEmpty: false }, (c) => { width = Math.max(width, String(c.value ?? '').length + 2); });
    col.width = Math.min(width, 60);
  });

  const stamp = now().toISOString();
  const fileName = `${r.filter.type}-report-${stamp.slice(0, 10).replaceAll('-', '')}-${stamp.slice(11, 16).replace(':', '')}.xlsx`;
  return { content: Buffer.from(await workbook.xlsx.writeBuffer()), fileName };
}
