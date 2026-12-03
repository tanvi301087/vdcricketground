// @ts-check
import { bookingsInRange } from './bookings.js';
import { collections } from './db.js';
import { addDays, addMonths, dateOnly, daysInMonth, fmtMonthTitle, fmtTimeRange, monthAbbrev, today, toDateJson, ymd } from './dates.js';
import { bookingDto, bookingDtos, endDate, eventPeriod, isMultiDay, slotForDay, startDate, endTime, startTime, toPaise, toRupees } from './model.js';
import { overlapping, withCustomers } from './query.js';
import { BOOKING_PAYMENT, BOOKING_REFUND, transactions } from './ledger.js';

/** @typedef {import('./model.js').BookingDoc} BookingDoc */

// ---------------- Dashboard (Services/DashboardService.cs) ----------------

/** GET /api/dashboard?year= : counts and totals (cancelled excluded), monthly chart, today / recent / upcoming lists. */
export async function dashboard(/** @type {number | undefined} */ year) {
  const { bookings, customers } = await collections();
  const t = today();
  const tomorrow = addDays(t, 1);
  const chartYear = year ?? t.getUTCFullYear();
  const active = { status: { $ne: 'Cancelled' } };
  const takingPlaceToday = overlapping(t, tomorrow);
  const upcoming = { startDateTime: { $gte: tomorrow }, status: { $nin: ['Cancelled', 'Completed'] } };

  const [totals] = await bookings.aggregate([
    { $match: active },
    { $group: { _id: null, total: { $sum: '$totalAmount' }, advance: { $sum: '$advanceAmount' }, remaining: { $sum: '$remainingAmount' } } },
  ]).toArray();

  const yearStart = ymd(chartYear, 1, 1);
  const isActive = { $ne: ['$status', 'Cancelled'] };
  const monthly = await bookings.aggregate([
    // Dates are stored as wall-clock values, so $month gives the local month (each booking counted where it starts).
    { $match: { startDateTime: { $gte: yearStart, $lt: ymd(chartYear + 1, 1, 1) } } },
    { $group: {
      _id: { $month: '$startDateTime' },
      bookings: { $sum: { $cond: [isActive, 1, 0] } },
      cancelled: { $sum: { $cond: [isActive, 0, 1] } },
      amount: { $sum: { $cond: [isActive, '$totalAmount', 0] } },
      advance: { $sum: { $cond: [isActive, '$advanceAmount', 0] } },
    } },
  ]).toArray();

  const list = async (/** @type {any} */ filter, /** @type {any} */ sort, /** @type {number} */ limit) =>
    bookingDtos(await withCustomers(await bookings.find(filter).sort(sort).limit(limit).toArray()));

  return {
    totalCustomers: await customers.countDocuments({}),
    totalBookings: await bookings.countDocuments(active),
    todayBookings: await bookings.countDocuments({ ...active, ...takingPlaceToday }),
    upcomingBookings: await bookings.countDocuments(upcoming),
    completedBookings: await bookings.countDocuments({ status: 'Completed' }),
    cancelledBookings: await bookings.countDocuments({ status: 'Cancelled' }),
    pendingBookings: await bookings.countDocuments({ status: 'Pending' }),
    confirmedBookings: await bookings.countDocuments({ status: 'Confirmed' }),
    totalBookingAmount: toRupees(toPaise(totals?.total)),
    totalAdvanceReceived: toRupees(toPaise(totals?.advance)),
    totalRemainingAmount: toRupees(toPaise(totals?.remaining)),
    chartYear,
    monthlySummary: Array.from({ length: 12 }, (_, i) => {
      const row = monthly.find((r) => r._id === i + 1);
      return {
        month: i + 1, monthName: monthAbbrev(i + 1),
        bookings: row?.bookings ?? 0, cancelled: row?.cancelled ?? 0,
        amount: toRupees(toPaise(row?.amount)), advance: toRupees(toPaise(row?.advance)),
      };
    }),
    todayList: await list({ ...active, ...takingPlaceToday }, { startDateTime: 1, _id: 1 }, 0),
    recentBookings: await list({}, { createdDate: -1, _id: -1 }, 6),
    upcomingList: await list(upcoming, { startDateTime: 1, _id: 1 }, 6),
    finance: await financeSummary(chartYear),
  };
}

/**
 * Financial cards and chart data for the dashboard (docs/FINANCE_DESIGN.md §3). Cards are all-time; charts are
 * for the chosen year (the collection trend: the last 30 days). Same transactions as the ledger and reports.
 */
async function financeSummary(/** @type {number} */ year) {
  const { bookings } = await collections();
  const all = await transactions({});
  const sum = (/** @type {typeof all} */ list, /** @type {'debit' | 'credit'} */ f) => list.reduce((s, t) => s + t[f], 0);
  const paymentsIn = sum(all.filter((t) => t.categoryKey === BOOKING_PAYMENT), 'credit');
  const refunds = sum(all.filter((t) => t.categoryKey === BOOKING_REFUND), 'debit');
  const otherIncome = sum(all.filter((t) => t.source === 'Entry'), 'credit');
  const expenses = sum(all.filter((t) => t.source === 'Entry'), 'debit');

  const activeBookings = await bookings.find({ status: { $ne: 'Cancelled' } }, { projection: { totalAmount: 1, remainingAmount: 1, advanceAmount: 1, paymentStatus: 1 } }).toArray();
  const revenue = activeBookings.reduce((s, b) => s + toPaise(b.totalAmount), 0);
  const pendingTotal = activeBookings.reduce((s, b) => s + toPaise(b.remainingAmount), 0);

  // Charts
  const inYear = all.filter((t) => t.date.getUTCFullYear() === year);
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const m = inYear.filter((t) => t.date.getUTCMonth() === i);
    return { month: i + 1, monthName: monthAbbrev(i + 1), income: toRupees(sum(m, 'credit')), expenses: toRupees(sum(m, 'debit')) };
  });
  /** @type {Map<string, number>} */
  const byCategory = new Map();
  for (const t of inYear.filter((x) => x.source === 'Entry' && x.debit > 0)) byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + t.debit);
  const t0 = today();
  const trend = Array.from({ length: 30 }, (_, i) => {
    const day = addDays(t0, i - 29);
    const d = all.filter((t) => t.date.getTime() === day.getTime() && (t.categoryKey === BOOKING_PAYMENT || t.categoryKey === BOOKING_REFUND));
    return { date: toDateJson(day), collected: toRupees(sum(d, 'credit') - sum(d, 'debit')) };
  });
  const statusCount = (/** @type {string} */ s) => activeBookings.filter((b) => (b.paymentStatus ?? 'Unpaid') === s).length;

  return {
    totalBookings: activeBookings.length,
    bookingRevenue: toRupees(revenue),
    paymentsReceived: toRupees(paymentsIn - refunds),
    pendingPayments: toRupees(pendingTotal),
    totalExpenses: toRupees(expenses),
    otherIncome: toRupees(otherIncome),
    netCashFlow: toRupees(paymentsIn + otherIncome - refunds - expenses),
    monthly,
    expenseCategories: [...byCategory.entries()].map(([category, v]) => ({ category, amount: toRupees(v) })).sort((a, b) => b.amount - a.amount),
    collectionTrend: trend,
    paymentStatus: [
      { status: 'Paid', bookings: statusCount('Paid') }, { status: 'Partially Paid', bookings: statusCount('PartiallyPaid') },
      { status: 'Unpaid', bookings: statusCount('Unpaid') },
    ],
    receivedVsPending: { received: toRupees(activeBookings.reduce((s, b) => s + toPaise(b.advanceAmount), 0)), pending: toRupees(pendingTotal) },
  };
}

// ---------------- Calendar (Services/CalendarService.cs + ApiMapper) ----------------
// Green = Available, Red = Booked (Confirmed/Completed), Yellow = Pending only, Grey = only Cancelled (free again).

const STATE_TEXT = { Booked: 'Booked', Pending: 'Pending', Cancelled: 'Cancelled (Free)', Available: 'Available' };

function dayState(/** @type {BookingDoc[]} */ list) {
  if (list.length === 0) return 'Available';
  if (list.some((b) => b.status === 'Confirmed' || b.status === 'Completed')) return 'Booked';
  if (list.some((b) => b.status === 'Pending')) return 'Pending';
  return 'Cancelled';
}

/** One month grid: 6 full weeks (month view) or just the weeks of the month (year view), Sunday first. */
function buildMonth(/** @type {number} */ y, /** @type {number} */ m, /** @type {BookingDoc[]} */ bookings, /** @type {boolean} */ fullGrid) {
  const t = today();
  const first = ymd(y, m, 1);
  const start = addDays(first, -first.getUTCDay());
  const weekCount = fullGrid ? 6 : Math.ceil((first.getUTCDay() + daysInMonth(y, m)) / 7);
  const weeks = [];
  for (let w = 0; w < weekCount; w++) {
    const week = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, w * 7 + d);
      // Every booking that occupies this day, including multi-day events (stable sort by start).
      const dayBookings = bookings.filter((b) => startDate(b) <= date && endDate(b) >= date)
        .sort((a, b) => a.startDateTime.getTime() - b.startDateTime.getTime());
      const state = dayState(dayBookings);
      const activeCount = dayBookings.filter((b) => b.status !== 'Cancelled').length;
      week.push({
        date, inCurrentMonth: date.getUTCMonth() === m - 1, state, activeCount, bookings: dayBookings,
        dto: {
          date: toDateJson(date), inCurrentMonth: date.getUTCMonth() === m - 1,
          isToday: date.getTime() === t.getTime(), isPast: date < t,
          state, stateText: STATE_TEXT[state], activeCount, hasMultiple: activeCount > 1,
          slots: dayBookings.filter((b) => b.status !== 'Cancelled').map((b) => ({
            bookingId: b._id, status: b.status, text: slotForDay(b, date),
            title: `${b.eventName}: ${eventPeriod(b)}`, customerName: b.customer?.customerName ?? '', isMultiDay: isMultiDay(b),
          })),
        },
      });
    }
    weeks.push(week);
  }
  const days = weeks.flat().filter((d) => d.inCurrentMonth);
  return { year: y, month: m, title: fmtMonthTitle(y, m), weeks, days };
}

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(Math.max(v, lo), hi);

/** GET /api/calendar/month?year=&month= */
export async function calendarMonth(/** @type {number | undefined} */ year, /** @type {number | undefined} */ month) {
  const t = today();
  const first = ymd(clamp(year ?? t.getUTCFullYear(), 2000, 2100), clamp(month ?? t.getUTCMonth() + 1, 1, 12), 1);
  const gridStart = addDays(first, -first.getUTCDay());
  const bookings = await bookingsInRange(gridStart, addDays(gridStart, 41));
  const cal = buildMonth(first.getUTCFullYear(), first.getUTCMonth() + 1, bookings, true);
  const prev = addMonths(first, -1);
  const next = addMonths(first, 1);

  const { bookings: col } = await collections();
  const upcoming = await withCustomers(await col.find({
    endDateTime: { $gt: t },   // includes events already in progress
    status: { $nin: ['Cancelled', 'Completed'] },
  }).sort({ startDateTime: 1, _id: 1 }).limit(8).toArray());

  return {
    year: cal.year, month: cal.month, title: cal.title,
    previous: { year: prev.getUTCFullYear(), month: prev.getUTCMonth() + 1 },
    next: { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 },
    bookedDays: cal.days.filter((d) => d.state === 'Booked').length,
    pendingDays: cal.days.filter((d) => d.state === 'Pending').length,
    availableDays: cal.days.filter((d) => !(d.date < t) && (d.state === 'Available' || d.state === 'Cancelled')).length,
    multipleBookingDays: cal.days.filter((d) => d.activeCount > 1).length,
    activeBookings: cal.days.reduce((s, d) => s + d.activeCount, 0),
    weeks: cal.weeks.map((w) => w.map((d) => d.dto)),
    upcomingBookings: bookingDtos(upcoming),
  };
}

/** GET /api/calendar/year?year= : 12 compact months. */
export async function calendarYear(/** @type {number | undefined} */ year) {
  const y = clamp(year ?? today().getUTCFullYear(), 2000, 2100);
  const bookings = await bookingsInRange(ymd(y, 1, 1), ymd(y, 12, 31));
  const months = Array.from({ length: 12 }, (_, i) => buildMonth(y, i + 1, bookings, false));
  const allDays = months.flatMap((m) => m.days);
  return {
    year: y,
    bookedDays: allDays.filter((d) => d.state === 'Booked').length,
    pendingDays: allDays.filter((d) => d.state === 'Pending').length,
    months: months.map((m) => ({
      year: m.year, month: m.month, title: m.title,
      bookedCount: m.days.filter((d) => d.state === 'Booked').length,
      weeks: m.weeks.map((w) => w.map((d) => d.dto)),
    })),
  };
}

/** GET /api/calendar/day?date= : the popup shown when a date is clicked. */
export async function calendarDay(/** @type {Date} */ date) {
  const day = dateOnly(date);
  const list = await bookingsInRange(day, day);
  const active = list.filter((b) => b.status !== 'Cancelled');
  const stateText = active.some((b) => b.status === 'Confirmed' || b.status === 'Completed') ? 'Booked' : active.length ? 'Pending' : 'Available';
  return {
    date: toDateJson(day), isPast: day < today(), stateText, activeCount: active.length,
    bookings: list.map((b) => ({
      booking: bookingDto(b),
      slotText: isMultiDay(b) ? slotForDay(b, day, false) : fmtTimeRange(startTime(b), endTime(b)),
    })),
  };
}
