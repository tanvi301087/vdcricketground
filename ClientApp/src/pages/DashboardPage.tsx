import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../components/common/Feedback';
import { StatCard } from '../components/common/StatCard';
import { usePageTitle } from '../context/PageTitleContext';
import { useApiQuery } from '../hooks/useApiQuery';
import { useQueryParams } from '../hooks/useQueryParams';
import { dashboardService } from '../services/dashboardService';
import type { MonthlySummaryRow } from '../types/api';
import { todayIso } from '../utils/dates';
import { dayOfMonth, eventDates, eventPeriod, eventTimes, money, monthShort } from '../utils/format';

// Chart.js is only needed on this page: load it separately to keep the first page load small.
const MonthlyChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.MonthlyChart })));
const StatusChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.StatusChart })));
const IncomeExpenseChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.IncomeExpenseChart })));
const ExpenseCategoryChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.ExpenseCategoryChart })));
const CollectionTrendChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.CollectionTrendChart })));
const PaymentStatusChart = lazy(() => import('../components/dashboard/DashboardCharts').then((m) => ({ default: m.PaymentStatusChart })));

function FinanceCard({ id, to, label, value, tone = '', icon }: { id: string; to: string; label: string; value: number; tone?: string; icon: string }) {
  return (
    <Link to={to} className="card border-0 shadow-sm h-100 text-decoration-none text-reset" id={id}>
      <div className="card-body py-3">
        <div className="text-muted small text-truncate"><i className={`bi ${icon}`}></i> {label}</div>
        <div className={`fs-5 fw-semibold text-nowrap ${tone}`}>{money(value)}</div>
      </div>
    </Link>
  );
}

export function DashboardPage() {
  usePageTitle('Dashboard');
  const { getInt, key } = useQueryParams();
  const { data, error, reload } = useApiQuery(() => dashboardService.get(getInt('year')), [key]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  const today = todayIso();
  const monthly = data.monthlySummary;
  const sum = (pick: (m: MonthlySummaryRow) => number) => monthly.reduce((t, m) => t + pick(m), 0);
  const f = data.finance;

  return (
    <>
      {/* Statistic cards */}
      <div className="row g-3 mb-3">
        <div className="col-6 col-md-4 col-xl-2"><StatCard to="/customers" icon="bi-people-fill" color="primary" value={data.totalCustomers} label="Total Customers" /></div>
        <div className="col-6 col-md-4 col-xl-2"><StatCard to="/bookings" icon="bi-journal-bookmark-fill" color="info" value={data.totalBookings} label={<>Total Bookings <small>(active)</small></>} /></div>
        <div className="col-6 col-md-4 col-xl-2"><StatCard to={`/bookings?date=${today}`} icon="bi-calendar-day-fill" color="danger" value={data.todayBookings} label="Today's Bookings" /></div>
        <div className="col-6 col-md-4 col-xl-2"><StatCard to="/calendar" icon="bi-calendar-week-fill" color="warning" value={data.upcomingBookings} label="Upcoming Bookings" /></div>
        <div className="col-6 col-md-4 col-xl-2"><StatCard to="/bookings?status=Completed" icon="bi-check-circle-fill" color="success" value={data.completedBookings} label="Completed" /></div>
        <div className="col-6 col-md-4 col-xl-2"><StatCard to="/bookings?status=Cancelled" icon="bi-x-circle-fill" color="secondary" value={data.cancelledBookings} label="Cancelled" /></div>
      </div>

      {/* Financial summary (all-time; pending money is never counted as cash) */}
      <div className="row g-3 mb-3" id="financeCards">
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finRevenue" to="/bookings" icon="bi-journal-text" label="Booking Revenue" value={f.bookingRevenue} /></div>
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finReceived" to="/finance-reports?type=collections" icon="bi-cash-coin" label="Payments Received" value={f.paymentsReceived} tone="text-success" /></div>
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finPending" to="/payments/pending" icon="bi-hourglass-split" label="Pending Payments" value={f.pendingPayments} tone="text-danger" /></div>
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finExpenses" to="/expenses?type=Debit" icon="bi-receipt" label="Total Expenses" value={f.totalExpenses} tone="text-danger" /></div>
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finOther" to="/expenses?type=Credit" icon="bi-plus-circle" label="Other Income" value={f.otherIncome} tone="text-success" /></div>
        <div className="col-6 col-md-4 col-xl"><FinanceCard id="finNet" to="/ledger" icon="bi-wallet2" label="Net Cash Flow" value={f.netCashFlow} tone={f.netCashFlow < 0 ? 'text-danger' : 'text-success'} /></div>
      </div>

      {/* Charts */}
      <div className="row g-3 mb-3">
        <div className="col-lg-8">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white d-flex align-items-center">
              <span className="fw-semibold"><i className="bi bi-bar-chart"></i> Monthly Bookings - {data.chartYear}</span>
              <div className="ms-auto btn-group btn-group-sm">
                <Link className="btn btn-outline-secondary" to={`/?year=${data.chartYear - 1}`} aria-label="Previous year"><i className="bi bi-chevron-left"></i></Link>
                <Link className="btn btn-outline-secondary" to={`/?year=${data.chartYear + 1}`} aria-label="Next year"><i className="bi bi-chevron-right"></i></Link>
              </div>
            </div>
            <div className="card-body"><Suspense fallback={<Spinner />}><MonthlyChart data={data} /></Suspense></div>
          </div>
        </div>
        <div className="col-lg-4">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white fw-semibold"><i className="bi bi-pie-chart"></i> Booking Status Summary</div>
            <div className="card-body">
              <Suspense fallback={<Spinner />}><StatusChart data={data} /></Suspense>
              <ul className="list-group list-group-flush mt-3 small">
                <li className="list-group-item d-flex justify-content-between px-0"><span><span className="dot bg-primary"></span> Confirmed</span><strong>{data.confirmedBookings}</strong></li>
                <li className="list-group-item d-flex justify-content-between px-0"><span><span className="dot bg-warning"></span> Pending</span><strong>{data.pendingBookings}</strong></li>
                <li className="list-group-item d-flex justify-content-between px-0"><span><span className="dot bg-success"></span> Completed</span><strong>{data.completedBookings}</strong></li>
                <li className="list-group-item d-flex justify-content-between px-0"><span><span className="dot bg-secondary"></span> Cancelled</span><strong>{data.cancelledBookings}</strong></li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Finance charts */}
      <div className="row g-3 mb-3">
        <div className="col-lg-8">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white fw-semibold"><i className="bi bi-bar-chart-line"></i> Monthly Income vs Expenses - {data.chartYear}</div>
            <div className="card-body"><Suspense fallback={<Spinner />}><IncomeExpenseChart finance={f} /></Suspense></div>
          </div>
        </div>
        <div className="col-lg-4">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white fw-semibold"><i className="bi bi-pie-chart"></i> Expenses by Category - {data.chartYear}</div>
            <div className="card-body"><Suspense fallback={<Spinner />}><ExpenseCategoryChart finance={f} /></Suspense></div>
          </div>
        </div>
        <div className="col-lg-8">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white d-flex">
              <span className="fw-semibold"><i className="bi bi-graph-up"></i> Collections - Last 30 Days</span>
              <Link to="/finance-reports?type=collections" className="ms-auto small">Report</Link>
            </div>
            <div className="card-body"><Suspense fallback={<Spinner />}><CollectionTrendChart finance={f} /></Suspense></div>
          </div>
        </div>
        <div className="col-lg-4">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white d-flex">
              <span className="fw-semibold"><i className="bi bi-hourglass-split"></i> Pending vs Completed Payments</span>
              <Link to="/payments/pending" className="ms-auto small">Pending</Link>
            </div>
            <div className="card-body">
              <Suspense fallback={<Spinner />}><PaymentStatusChart finance={f} /></Suspense>
              <ul className="list-group list-group-flush mt-3 small" id="paymentStatusList">
                {f.paymentStatus.map((s, i) => (
                  <li key={s.status} className="list-group-item d-flex justify-content-between px-0">
                    <span><span className={`dot ${['bg-success', 'bg-warning', 'bg-danger'][i]}`}></span> {s.status}</span><strong>{s.bookings}</strong>
                  </li>
                ))}
                <li className="list-group-item d-flex justify-content-between px-0"><span>Received</span><strong className="text-success">{money(f.receivedVsPending.received)}</strong></li>
                <li className="list-group-item d-flex justify-content-between px-0"><span>Pending</span><strong className="text-danger">{money(f.receivedVsPending.pending)}</strong></li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <div className="row g-3 mb-3">
        {/* Today's + upcoming bookings */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white d-flex">
              <span className="fw-semibold"><i className="bi bi-calendar-check"></i> Today &amp; Upcoming Bookings</span>
              <Link to="/calendar" className="ms-auto small">Open calendar</Link>
            </div>
            <div className="list-group list-group-flush">
              {data.todayList.length === 0 && data.upcomingList.length === 0 && (
                <div className="list-group-item text-muted text-center py-4">No upcoming bookings.</div>
              )}
              {[...data.todayList, ...data.upcomingList].map((b) => {
                const isToday = b.startDate <= today && b.endDate >= today;
                return (
                  <Link key={b.id} to={`/bookings/${b.id}`} className="list-group-item list-group-item-action d-flex align-items-center gap-3">
                    <div className={`date-chip ${isToday ? 'today' : ''}`}>
                      <span>{dayOfMonth(b.startDate)}</span><small>{monthShort(b.startDate)}</small>
                    </div>
                    <div className="flex-grow-1">
                      <div className="fw-semibold">{b.customerName} <span className="text-muted small">- {b.eventName}</span></div>
                      <div className="small text-muted">
                        <i className="bi bi-clock"></i> {b.isMultiDay ? eventPeriod(b) : eventTimes(b)} &nbsp; <i className="bi bi-telephone"></i> {b.mobileNumber}
                      </div>
                    </div>
                    <div className="text-end">
                      {isToday && <><span className="badge text-bg-danger mb-1">Today</span><br /></>}
                      <StatusBadge status={b.status} />
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>

        {/* Recent bookings */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-header bg-white d-flex">
              <span className="fw-semibold"><i className="bi bi-clock-history"></i> Recent Bookings</span>
              <Link to="/bookings" className="ms-auto small">View all</Link>
            </div>
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light"><tr><th>Booking No.</th><th>Customer</th><th>Date</th><th className="text-end">Amount</th><th>Status</th></tr></thead>
                <tbody>
                  {data.recentBookings.length === 0 && <tr><td colSpan={5} className="text-center text-muted py-4">No bookings yet.</td></tr>}
                  {data.recentBookings.map((b) => (
                    <tr key={b.id}>
                      <td><Link to={`/bookings/${b.id}`}>{b.bookingNumber}</Link></td>
                      <td>{b.customerName}</td>
                      <td className="text-nowrap">{eventDates(b)}</td>
                      <td className="text-end text-nowrap">{money(b.totalAmount)}</td>
                      <td><StatusBadge status={b.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Monthly summary table */}
      <div className="card border-0 shadow-sm">
        <div className="card-header bg-white fw-semibold"><i className="bi bi-table"></i> Monthly Booking Summary - {data.chartYear}</div>
        <div className="table-responsive">
          <table className="table table-sm table-striped align-middle mb-0">
            <thead className="table-light">
              <tr><th>Month</th><th className="text-center">Active Bookings</th><th className="text-center">Cancelled</th><th className="text-end">Booking Amount</th><th className="text-end">Advance Received</th></tr>
            </thead>
            <tbody>
              {data.monthlySummary.map((m) => (
                <tr key={m.month}>
                  <td><Link to={`/calendar?year=${data.chartYear}&month=${m.month}`}>{m.monthName} {data.chartYear}</Link></td>
                  <td className="text-center">{m.bookings}</td>
                  <td className="text-center">{m.cancelled}</td>
                  <td className="text-end">{money(m.amount)}</td>
                  <td className="text-end">{money(m.advance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="table-light fw-semibold">
              <tr>
                <td>Total</td>
                <td className="text-center">{sum((m) => m.bookings)}</td>
                <td className="text-center">{sum((m) => m.cancelled)}</td>
                <td className="text-end">{money(sum((m) => m.amount))}</td>
                <td className="text-end">{money(sum((m) => m.advance))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );
}
