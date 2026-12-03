import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '../../components/common/DataTable';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { PaymentDialog } from '../../components/finance/PaymentDialog';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { financeService } from '../../services/financeService';
import { GROUND_TYPES, PAYMENT_STATUSES, type PendingPayment } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';
import { date, money, paymentBadgeClass } from '../../utils/format';

/** Bookings that still have money to collect, with Receive Payment for each. */
export function PendingPaymentsPage() {
  usePageTitle('Pending Payments');
  const { get, key } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [receiving, setReceiving] = useState<PendingPayment | null>(null);

  const search = get('search');
  const groundType = GROUND_TYPES.find((g) => g.value === get('groundType'))?.value ?? null;
  const paymentStatus = PAYMENT_STATUSES.find((s) => s.value === get('paymentStatus'))?.value ?? null;
  const from = isValidIsoDate(get('from')) ? get('from') : null;
  const to = isValidIsoDate(get('to')) ? get('to') : null;
  const hasFilter = !!(search || groundType || paymentStatus || from || to);
  const { data, loading, error, reload } = useApiQuery(() => financeService.pending({ search, groundType, paymentStatus, from, to }), [key]);

  const onFilter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (n: string) => String(f.get(n) ?? '');
    navigate(`/payments/pending${buildQuery({ search: v('search').trim(), groundType: v('groundType'), paymentStatus: v('paymentStatus'), from: v('from'), to: v('to') })}`);
  };

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        <form key={key} onSubmit={onFilter} className="row g-2 mb-3 align-items-end">
          <div className="col-lg-3">
            <label htmlFor="pendSearch" className="form-label small text-muted mb-1">Customer / booking no. / event</label>
            <input id="pendSearch" name="search" className="form-control" defaultValue={search ?? ''} placeholder="Search…" />
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="pendGround" className="form-label small text-muted mb-1">Ground</label>
            <select id="pendGround" name="groundType" className="form-select" defaultValue={groundType ?? ''}>
              <option value="">All</option>{GROUND_TYPES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="pendStatus" className="form-label small text-muted mb-1">Payment status</label>
            <select id="pendStatus" name="paymentStatus" className="form-select" defaultValue={paymentStatus ?? ''}>
              <option value="">Unpaid + Partially Paid</option>
              {PAYMENT_STATUSES.filter((s) => s.value !== 'Paid').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="pendFrom" className="form-label small text-muted mb-1">Event from</label>
            <input id="pendFrom" type="date" name="from" className="form-control" defaultValue={from ?? ''} />
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="pendTo" className="form-label small text-muted mb-1">Event to</label>
            <input id="pendTo" type="date" name="to" className="form-control" defaultValue={to ?? ''} />
          </div>
          <div className="col-lg-1 d-flex gap-2">
            <button type="submit" className="btn btn-outline-primary" title="Filter"><i className="bi bi-funnel"></i></button>
            {hasFilter && <Link to="/payments/pending" className="btn btn-outline-secondary" title="Clear">✕</Link>}
          </div>
        </form>

        {error && <ErrorPanel error={error} onRetry={reload} />}
        {loading && !data && <Spinner />}
        {data && (
          <>
            <div className="row g-2 text-center mb-3">
              <div className="col-6 col-md-3"><MoneyBox label="Bookings" value={String(data.count)} /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Booking amount" value={money(data.totals.totalAmount)} /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Received" value={money(data.totals.receivedAmount)} className="text-success" /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Pending" value={money(data.totals.pendingAmount)} className="text-danger" /></div>
            </div>
            <DataTable<PendingPayment>
              id="pendingTable"
              rows={data.items}
              rowKey={(r) => r.bookingId}
              initialSort={{ key: 'eventDate' }}
              searchText={(r) => `${r.customerName} ${r.mobileNumber} ${r.bookingNumber} ${r.eventName}`}
              empty={hasFilter ? 'No pending payments match your filters.' : 'No pending payments. Every booking is fully paid.'}
              columns={[
                { key: 'customerName', label: 'Customer', render: (r) => <><Link to={`/customers/${r.customerId}`}>{r.customerName}</Link><br /><small className="text-muted">{r.mobileNumber}</small></> },
                { key: 'bookingNumber', label: 'Booking', render: (r) => <><Link to={`/bookings/${r.bookingId}`} className="fw-semibold">{r.bookingNumber}</Link><br /><small className="text-muted">{r.eventName}</small></> },
                { key: 'bookingDate', label: 'Booked on', className: 'd-none d-lg-table-cell text-nowrap', render: (r) => date(r.bookingDate) },
                { key: 'eventDate', label: 'Event date', className: 'text-nowrap', render: (r) => <>{date(r.eventDate)}<br /><small className="text-muted">{r.groundTypeText}</small></> },
                { key: 'totalAmount', label: 'Total', align: 'end', className: 'd-none d-md-table-cell', render: (r) => money(r.totalAmount) },
                { key: 'receivedAmount', label: 'Received', align: 'end', className: 'd-none d-md-table-cell', render: (r) => money(r.receivedAmount) },
                { key: 'pendingAmount', label: 'Pending', align: 'end', render: (r) => <span className="fw-semibold text-danger">{money(r.pendingAmount)}</span> },
                { key: 'paymentStatus', label: 'Status', render: (r) => <span className={paymentBadgeClass(r.paymentStatusText)}>{r.paymentStatusText}</span> },
                { key: 'actions', label: '', sortable: false, align: 'end', render: (r) => (
                  <button type="button" className="btn btn-sm btn-success" onClick={() => setReceiving(r)}>
                    <i className="bi bi-cash-coin"></i> <span className="d-none d-sm-inline">Receive Payment</span>
                  </button>
                ) },
              ]}
            />
          </>
        )}
      </div>

      {receiving && (
        <PaymentDialog show mode="receive"
          target={{ bookingId: receiving.bookingId, bookingNumber: receiving.bookingNumber, customerName: receiving.customerName,
            totalAmount: receiving.totalAmount, receivedAmount: receiving.receivedAmount, pendingAmount: receiving.pendingAmount }}
          onHide={() => setReceiving(null)}
          onSaved={(_r, message) => { setReceiving(null); if (message) flash.success(message); reload(); }} />
      )}
    </div>
  );
}
