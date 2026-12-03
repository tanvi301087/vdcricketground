import { Link, useNavigate, useParams } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { customerService } from '../../services/customerService';
import { isApiError } from '../../utils/errors';
import { dateTimeText, eventDates, eventTimes, money } from '../../utils/format';

export function CustomerDetailsPage() {
  usePageTitle('Customer Details');
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const confirm = useConfirm();
  const flash = useFlash();
  const { data, loading, error, reload } = useApiQuery(() => customerService.get(id), [id]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const c = data.customer;

  const onDelete = async () => {
    if (!(await confirm({ message: `Delete customer "${c.customerName}"? This cannot be undone.`, confirmText: 'Delete' }))) return;
    try {
      const result = await customerService.remove(id);
      flash.success(result.message ?? 'Customer deleted.', '/customers');
    } catch (e) {
      flash.error(isApiError(e) ? e.message : 'The customer could not be deleted.', '/customers');
    }
    navigate('/customers');
  };

  return (
    <div className="row g-3">
      <div className="col-lg-4">
        <div className="card border-0 shadow-sm">
          <div className="card-body">
            <div className="d-flex align-items-center gap-3 mb-3">
              <div className="avatar">{c.customerName.length > 0 ? c.customerName[0].toUpperCase() : '?'}</div>
              <div>
                <h2 className="h5 mb-0">{c.customerName}</h2>
                <a href={`tel:${c.mobileNumber}`} className="text-decoration-none"><i className="bi bi-telephone"></i> {c.mobileNumber}</a>
              </div>
            </div>
            <dl className="row small mb-0">
              <dt className="col-5 text-muted">Email</dt><dd className="col-7">{c.email ?? '-'}</dd>
              <dt className="col-5 text-muted">City</dt><dd className="col-7">{c.city ?? '-'}</dd>
              <dt className="col-5 text-muted">Address</dt><dd className="col-7">{c.address ?? '-'}</dd>
              <dt className="col-5 text-muted">Created</dt><dd className="col-7">{dateTimeText(c.createdDate)}</dd>
              {c.modifiedDate && (
                <>
                  <dt className="col-5 text-muted">Modified</dt><dd className="col-7">{dateTimeText(c.modifiedDate)}</dd>
                </>
              )}
            </dl>
          </div>
          <div className="card-footer bg-white d-flex flex-wrap gap-2">
            <Link to={`/bookings/new?customerId=${c.id}`} className="btn btn-success btn-sm"><i className="bi bi-calendar-plus"></i> New Booking</Link>
            <Link to={`/customers/${c.id}/edit`} className="btn btn-primary btn-sm"><i className="bi bi-pencil"></i> Edit</Link>
            <Link to={`/ledger?customerId=${c.id}`} className="btn btn-outline-secondary btn-sm" id="customerLedgerLink"><i className="bi bi-journal-text"></i> Ledger</Link>
            {data.bookings.length === 0 && (
              <button type="button" className="btn btn-outline-danger btn-sm" onClick={onDelete}><i className="bi bi-trash"></i> Delete</button>
            )}
            <Link to="/customers" className="btn btn-light btn-sm ms-auto">Back</Link>
          </div>
        </div>

        <div className="card border-0 shadow-sm mt-3">
          <div className="card-body small">
            <div className="d-flex justify-content-between mb-1"><span className="text-muted">Active bookings</span><strong>{data.activeBookings}</strong></div>
            <div className="d-flex justify-content-between mb-1"><span className="text-muted">Total amount</span><strong>{money(data.totalAmount)}</strong></div>
            <div className="d-flex justify-content-between mb-1"><span className="text-muted">Advance received</span><strong className="text-success">{money(data.advanceAmount)}</strong></div>
            <div className="d-flex justify-content-between"><span className="text-muted">Remaining</span><strong className="text-danger">{money(data.remainingAmount)}</strong></div>
          </div>
        </div>
      </div>

      <div className="col-lg-8">
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white fw-semibold"><i className="bi bi-journal-bookmark"></i> Booking History ({data.bookings.length})</div>
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr><th>Booking No.</th><th>Date &amp; Time</th><th>Event</th><th className="text-end">Total</th><th className="text-end">Remaining</th><th>Status</th></tr>
              </thead>
              <tbody>
                {data.bookings.length === 0 && (
                  <tr><td colSpan={6} className="text-center text-muted py-4">No bookings for this customer yet.</td></tr>
                )}
                {data.bookings.map((b) => (
                  <tr key={b.id}>
                    <td><Link to={`/bookings/${b.id}`}>{b.bookingNumber}</Link></td>
                    <td className="text-nowrap">{eventDates(b)}<br /><small className="text-muted">{eventTimes(b)}</small></td>
                    <td>{b.eventName}</td>
                    <td className="text-end text-nowrap">{money(b.totalAmount)}</td>
                    <td className="text-end text-nowrap">{money(b.remainingAmount)}</td>
                    <td><StatusBadge status={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
