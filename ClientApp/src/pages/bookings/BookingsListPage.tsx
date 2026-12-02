import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { Pagination } from '../../components/common/Pagination';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { bookingService } from '../../services/bookingService';
import { BOOKING_STATUSES, type Booking } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { eventDates, eventTimes, money } from '../../utils/format';

export function BookingsListPage() {
  usePageTitle('Bookings');
  const { get, getInt, key } = useQueryParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const flash = useFlash();

  const search = get('search');
  const dateParam = get('date');
  const date = isValidIsoDate(dateParam) ? dateParam : null;
  const statusParam = get('status');
  const status = BOOKING_STATUSES.find((s) => s.toLowerCase() === statusParam?.toLowerCase()) ?? null;
  const page = getInt('page') ?? 1;
  const hasFilter = !!search || !!date || !!status;


  const { data, loading, error, reload } = useApiQuery(() => bookingService.list({ search, date, status, page }), [key]);

  const onFilter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (name: string) => String(f.get(name) ?? '');
    navigate(`/bookings${buildQuery({ search: value('search').trim(), date: value('date'), status: value('status') })}`);
  };

  const onCancel = async (b: Booking) => {
    const ok = await confirm({
      message: `Cancel booking ${b.bookingNumber} for ${b.customerName} on ${eventDates(b)}? The date/time will become available again.`,
      confirmText: 'Yes, cancel booking',
    });
    if (!ok) return;
    try {
      const result = await bookingService.cancel(b.id, null);
      flash.success(result.message ?? 'Booking cancelled.', `/bookings/${b.id}`);
    } catch (e) {
      flash.error(isApiError(e) ? e.message : 'The booking could not be cancelled.', `/bookings/${b.id}`);
    }
    navigate(`/bookings/${b.id}`);
  };

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        <form key={key} onSubmit={onFilter} className="row g-2 mb-3 align-items-end">
          <div className="col-lg-4">
            <label htmlFor="bookingSearch" className="form-label small text-muted mb-1">Customer name / mobile / booking no.</label>
            <div className="input-group">
              <span className="input-group-text"><i className="bi bi-search"></i></span>
              <input id="bookingSearch" type="text" name="search" defaultValue={search ?? ''} className="form-control" placeholder="Search…" />
            </div>
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="bookingDate" className="form-label small text-muted mb-1">Booking date</label>
            <input id="bookingDate" type="date" name="date" defaultValue={date ?? ''} className="form-control" />
          </div>
          <div className="col-6 col-lg-2">
            <label htmlFor="bookingStatus" className="form-label small text-muted mb-1">Status</label>
            <select id="bookingStatus" name="status" className="form-select" defaultValue={status ?? ''}>
              <option value="">All</option>
              {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-lg-4 d-flex gap-2">
            <button type="submit" className="btn btn-outline-primary"><i className="bi bi-funnel"></i> Filter</button>
            {hasFilter && <Link to="/bookings" className="btn btn-outline-secondary">Clear</Link>}
            <Link to="/bookings/new" className="btn btn-primary ms-auto"><i className="bi bi-plus-lg"></i> New Booking</Link>
          </div>
        </form>

        {error && <ErrorPanel error={error} onRetry={reload} />}
        {loading && !data && <Spinner />}

        {data && (
          <>
            <div className="table-responsive">
              <table className="table table-hover align-middle">
                <thead className="table-light">
                  <tr>
                    <th>Booking No.</th>
                    <th>Date &amp; Time</th>
                    <th>Customer</th>
                    <th className="d-none d-md-table-cell">Event</th>
                    <th className="text-end">Total</th>
                    <th className="text-end d-none d-lg-table-cell">Advance</th>
                    <th className="text-end">Remaining</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody style={{ opacity: loading ? 0.6 : 1 }}>
                  {data.items.length === 0 && (
                    <tr>
                      <td colSpan={9} className="text-center text-muted py-5">
                        <i className="bi bi-journal-x fs-2 d-block mb-2"></i>
                        {hasFilter ? 'No bookings match your filters.' : 'No bookings yet. Click "New Booking" to add one.'}
                      </td>
                    </tr>
                  )}
                  {data.items.map((b) => (
                    <tr key={b.id} className={b.status === 'Cancelled' ? 'row-cancelled' : ''}>
                      <td><Link to={`/bookings/${b.id}`} className="fw-semibold text-decoration-none">{b.bookingNumber}</Link></td>
                      <td className="text-nowrap">{eventDates(b)}<br /><small className="text-muted">{eventTimes(b)}</small></td>
                      <td>{b.customerName}<br /><small className="text-muted">{b.mobileNumber}</small></td>
                      <td className="d-none d-md-table-cell">{b.eventName}</td>
                      <td className="text-end text-nowrap">{money(b.totalAmount)}</td>
                      <td className="text-end text-nowrap d-none d-lg-table-cell">{money(b.advanceAmount)}</td>
                      <td className="text-end text-nowrap">{money(b.remainingAmount)}</td>
                      <td><StatusBadge status={b.status} /></td>
                      <td className="text-end text-nowrap">
                        <Link to={`/bookings/${b.id}`} className="btn btn-sm btn-outline-secondary me-1" title="View"><i className="bi bi-eye"></i></Link>
                        {b.status !== 'Cancelled' && (
                          <>
                            <Link to={`/bookings/${b.id}/edit`} className="btn btn-sm btn-outline-primary me-1" title="Edit"><i className="bi bi-pencil"></i></Link>
                            <button type="button" className="btn btn-sm btn-outline-danger" title="Cancel booking" onClick={() => onCancel(b)}>
                              <i className="bi bi-x-circle"></i>
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination paging={data} />
          </>
        )}
      </div>
    </div>
  );
}
