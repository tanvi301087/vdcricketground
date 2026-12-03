import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { reportService, type ReportQuery } from '../../services/reportService';
import { BOOKING_STATUSES, GROUND_TYPES, REPORT_TYPES, type ReportType } from '../../types/api';
import { isApiError } from '../../utils/errors';
import { dateTimeText, eventDates, eventTimes, money } from '../../utils/format';

/** /reports?type=daily|monthly|datewise|customer|status|payment&fromDate&toDate&month&customer&status */
export function ReportsPage() {
  usePageTitle('Reports');
  const { get, key } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [exporting, setExporting] = useState(false);

  // Accept old-style parameter names too (Type, FromDate, …): get() is case-insensitive.
  const query: ReportQuery = {
    type: get('type'),
    fromDate: get('fromDate'),
    toDate: get('toDate'),
    month: get('month'),
    customer: get('customer'),
    status: get('status'),
    groundType: get('groundType'),
  };
  const { data, loading, error, reload } = useApiQuery(() => reportService.get(query), [key]);

  // The server fills in the effective filter (defaults, normalised dates); show those in the form.
  const f = data?.filter;
  const type: ReportType = f?.type ?? ((query.type as ReportType) || 'daily');
  const formRef = useRef<HTMLFormElement>(null);

  const isDaily = type === 'daily';
  const isMonthly = type === 'monthly';
  const isPayment = type === 'payment';

  /** Current filter values in the form (used by Show and by Excel, like the old form's two submit buttons). */
  const formQuery = (): ReportQuery => {
    const values = new FormData(formRef.current ?? undefined);
    const value = (name: string) => String(values.get(name) ?? '');
    return {
      type,
      fromDate: isMonthly ? null : value('fromDate'),
      toDate: isDaily || isMonthly ? null : value('toDate'),
      month: isMonthly ? value('month') : null,
      customer: value('customer').trim(),
      status: value('status'),
      groundType: value('groundType'),
    };
  };

  const onShow = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/reports${buildQuery({ ...formQuery() })}`);
  };

  const onExport = async () => {
    setExporting(true);
    try {
      await reportService.exportExcel(formQuery());
    } catch (e) {
      flash.error(isApiError(e) ? e.message : 'The Excel file could not be created.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      {/* Report type tabs */}
      <ul className="nav nav-pills report-tabs mb-3 no-print">
        {REPORT_TYPES.map((t) => (
          <li className="nav-item" key={t.key}>
            <Link className={`nav-link ${t.key === type ? 'active' : ''}`} to={`/reports?type=${t.key}`}>{t.name.replace(' Report', '')}</Link>
          </li>
        ))}
      </ul>

      {/* Filters */}
      <div className="card border-0 shadow-sm mb-3 no-print">
        <div className="card-body">
          <form ref={formRef} key={JSON.stringify(f ?? query)} onSubmit={onShow} id="reportForm" className="row g-2 align-items-end">
            {isDaily ? (
              <div className="col-sm-6 col-lg-3">
                <label htmlFor="FromDate" className="form-label small text-muted mb-1">Date</label>
                <input id="FromDate" name="fromDate" type="date" className="form-control" defaultValue={f?.fromDate ?? ''} />
              </div>
            ) : isMonthly ? (
              <div className="col-sm-6 col-lg-3">
                <label htmlFor="Month" className="form-label small text-muted mb-1">Month</label>
                <input id="Month" name="month" type="month" className="form-control" defaultValue={f?.month ?? ''} />
              </div>
            ) : (
              <>
                <div className="col-6 col-lg-2">
                  <label htmlFor="FromDate" className="form-label small text-muted mb-1">From Date</label>
                  <input id="FromDate" name="fromDate" type="date" className="form-control" defaultValue={f?.fromDate ?? ''} />
                </div>
                <div className="col-6 col-lg-2">
                  <label htmlFor="ToDate" className="form-label small text-muted mb-1">To Date</label>
                  <input id="ToDate" name="toDate" type="date" className="form-control" defaultValue={f?.toDate ?? ''} />
                </div>
              </>
            )}
            <div className="col-sm-6 col-lg-3">
              <label htmlFor="Customer" className="form-label small text-muted mb-1">Customer name / mobile</label>
              <input id="Customer" type="text" className="form-control" name="customer" placeholder="All customers" defaultValue={f?.customer ?? ''} />
            </div>
            <div className="col-sm-6 col-lg-2">
              <label htmlFor="Status" className="form-label small text-muted mb-1">Booking Status</label>
              <select id="Status" name="status" className="form-select" defaultValue={f?.status ?? ''}>
                <option value="">All</option>
                {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="col-sm-6 col-lg-2">
              <label htmlFor="GroundType" className="form-label small text-muted mb-1">Ground</label>
              <select id="GroundType" name="groundType" className="form-select" defaultValue={f?.groundType ?? ''}>
                <option value="">All</option>
                {GROUND_TYPES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </div>
            <div className="col-lg d-flex flex-wrap gap-2">
              <button type="submit" className="btn btn-primary"><i className="bi bi-funnel"></i> Show</button>
              <button type="button" className="btn btn-success" onClick={onExport} disabled={exporting}>
                {exporting ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-file-earmark-excel"></i>} Excel
              </button>
              <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}><i className="bi bi-printer"></i> Print</button>
            </div>
          </form>
        </div>
      </div>

      {error && <ErrorPanel error={error} onRetry={reload} />}
      {!data && !error && <Spinner />}

      {data && (
        <div className="card border-0 shadow-sm report-area" style={{ opacity: loading ? 0.6 : 1 }}>
          <div className="card-body">
            <div className="d-flex flex-wrap justify-content-between align-items-start mb-3">
              <div>
                <div className="print-only fw-semibold">Party Plot Booking</div>
                <h2 className="h5 mb-0">{data.title}</h2>
                <div className="text-muted small">
                  Period: {data.periodText}
                  {data.filter.customer && <span> · Customer: {data.filter.customer}</span>}
                  {data.filter.status && <span> · Status: {data.filter.status}</span>}
                  {data.filter.groundType && <span> · Ground: {GROUND_TYPES.find((g) => g.value === data.filter.groundType)?.label}</span>}
                </div>
              </div>
              <div className="small text-muted">Generated: {dateTimeText(data.generatedAt)}</div>
            </div>

            {/* Totals */}
            <div className="row g-2 mb-3">
              <div className="col-6 col-md-3"><MoneyBox label="Bookings" value={data.countedBookings} /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Total Booking Amount" value={money(data.totalAmount)} /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Total Received" value={money(data.totalAdvance)} className="text-success" /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Total Remaining Amount" value={money(data.totalRemaining)} className="text-danger" /></div>
            </div>
            {data.totalsExcludeCancelled && <p className="small text-muted"><i className="bi bi-info-circle"></i> Totals exclude cancelled bookings.</p>}

            {type === 'customer' && (
              <div className="table-responsive mb-4">
                <table className="table table-sm table-bordered align-middle">
                  <thead className="table-light">
                    <tr><th>#</th><th>Customer Name</th><th>Mobile</th><th className="text-center">Bookings</th><th className="text-center">Cancelled</th><th className="text-end">Total Amount</th><th className="text-end">Advance</th><th className="text-end">Remaining</th></tr>
                  </thead>
                  <tbody>
                    {data.customerSummary.length === 0 && <tr><td colSpan={8} className="text-center text-muted py-4">No records found for the selected filters.</td></tr>}
                    {data.customerSummary.map((c, i) => (
                      <tr key={c.mobileNumber + i}>
                        <td>{i + 1}</td><td>{c.customerName}</td><td>{c.mobileNumber}</td>
                        <td className="text-center">{c.totalBookings}</td><td className="text-center">{c.cancelledBookings}</td>
                        <td className="text-end">{money(c.totalAmount)}</td><td className="text-end">{money(c.advanceAmount)}</td><td className="text-end">{money(c.remainingAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {type === 'status' && (
              <div className="table-responsive mb-4">
                <table className="table table-sm table-bordered align-middle">
                  <thead className="table-light">
                    <tr><th>Status</th><th className="text-center">Bookings</th><th className="text-end">Total Amount</th><th className="text-end">Advance</th><th className="text-end">Remaining</th></tr>
                  </thead>
                  <tbody>
                    {data.statusSummary.map((s) => (
                      <tr key={s.status}>
                        <td><StatusBadge status={s.status} /></td><td className="text-center">{s.count}</td>
                        <td className="text-end">{money(s.totalAmount)}</td><td className="text-end">{money(s.advanceAmount)}</td><td className="text-end">{money(s.remainingAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(type === 'customer' || type === 'status') && <h3 className="h6 text-muted">Booking details</h3>}

            <div className="table-responsive">
              <table className="table table-sm table-bordered table-striped align-middle report-table">
                <thead className="table-light">
                  <tr>
                    <th>#</th><th>Booking No.</th><th>Event Date(s)</th><th>Time</th><th>Customer</th><th>Mobile</th><th>Event</th><th>Ground</th><th>Status</th>
                    <th className="text-end">Total</th><th className="text-end">Received</th><th className="text-end">Remaining</th>
                    {isPayment && <th>Payment</th>}
                    <th>Received By</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.length === 0 && (
                    <tr><td colSpan={isPayment ? 14 : 13} className="text-center text-muted py-4">No bookings found for the selected filters.</td></tr>
                  )}
                  {data.rows.map((b, i) => (
                    <tr key={b.id} className={b.status === 'Cancelled' ? 'row-cancelled' : ''}>
                      <td>{i + 1}</td>
                      <td className="text-nowrap"><Link to={`/bookings/${b.id}`}>{b.bookingNumber}</Link></td>
                      <td className="text-nowrap">{eventDates(b)}</td>
                      <td className="text-nowrap">{eventTimes(b)}</td>
                      <td>{b.customerName}</td>
                      <td>{b.mobileNumber}</td>
                      <td>{b.eventName}</td>
                      <td className="text-nowrap">{b.groundTypeText}</td>
                      <td>{b.status}</td>
                      <td className="text-end text-nowrap">{money(b.totalAmount)}</td>
                      <td className="text-end text-nowrap">{money(b.advanceAmount)}</td>
                      <td className="text-end text-nowrap">{money(b.remainingAmount)}</td>
                      {isPayment && <td>{b.paymentStatus}</td>}
                      <td>{b.receivedBy ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
                {data.rows.length > 0 && (
                  <tfoot className="table-light fw-semibold">
                    <tr>
                      <td colSpan={9} className="text-end">Total{data.totalsExcludeCancelled ? ' (excluding cancelled)' : ''}</td>
                      <td className="text-end text-nowrap">{money(data.totalAmount)}</td>
                      <td className="text-end text-nowrap">{money(data.totalAdvance)}</td>
                      <td className="text-end text-nowrap">{money(data.totalRemaining)}</td>
                      {isPayment && <td></td>}
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
