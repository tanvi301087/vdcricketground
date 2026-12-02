import { useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { Link, useParams } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { bookingService } from '../../services/bookingService';
import { parseParts } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { dateTimeText, dayDateTime, eventDates, eventPeriod, money } from '../../utils/format';

export function BookingDetailsPage() {
  const id = Number(useParams().id);
  const confirm = useConfirm();
  const flash = useFlash();
  const { data, loading, error, reload } = useApiQuery(() => bookingService.get(id), [id]);
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  usePageTitle(data ? `Booking ${data.booking.bookingNumber}` : 'Booking');

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;

  const b = data.booking;
  const isCancelled = b.status === 'Cancelled';
  const start = parseParts(b.startDate);

  const runAction = async (action: () => Promise<{ message: string | null }>) => {
    setBusy(true);
    try {
      const result = await action();
      if (result.message) flash.success(result.message);
    } catch (e) {
      flash.error(isApiError(e) ? e.message : 'The action could not be completed.');
    } finally {
      setBusy(false);
      reload();
      window.scrollTo({ top: 0 });
    }
  };

  const onComplete = async () => {
    const ok = await confirm({ message: `Mark booking ${b.bookingNumber} as completed?`, confirmText: 'Mark Completed', variant: 'success' });
    if (ok) await runAction(() => bookingService.complete(id));
  };

  const onCancel = async () => {
    setShowCancel(false);
    await runAction(() => bookingService.cancel(id, reason.trim() || null));
    setReason('');
  };

  return (
    <div className="row g-3">
      <div className="col-lg-8">
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white d-flex align-items-center">
            <span className="fw-semibold"><i className="bi bi-journal-bookmark"></i> {b.bookingNumber}</span>
            <StatusBadge status={b.status} className="ms-2 fs-6" />
          </div>
          <div className="card-body">
            <div className="row g-4">
              <div className="col-md-6">
                <h6 className="section-title">Event</h6>
                <dl className="row mb-0">
                  <dt className="col-5 text-muted fw-normal">Event</dt><dd className="col-7 fw-semibold">{b.eventName}</dd>
                  <dt className="col-5 text-muted fw-normal">Event Start</dt><dd className="col-7 fw-semibold">{dayDateTime(b.startDateTime)}</dd>
                  <dt className="col-5 text-muted fw-normal">Event End</dt><dd className="col-7 fw-semibold">{dayDateTime(b.endDateTime)}</dd>
                  <dt className="col-5 text-muted fw-normal">Duration</dt><dd className="col-7">{b.isMultiDay ? `${b.numberOfDays} days` : 'One day'}</dd>
                </dl>
              </div>
              <div className="col-md-6">
                <h6 className="section-title">Customer</h6>
                <dl className="row mb-0">
                  <dt className="col-5 text-muted fw-normal">Name</dt>
                  <dd className="col-7"><Link to={`/customers/${b.customerId}`}>{b.customerName}</Link></dd>
                  <dt className="col-5 text-muted fw-normal">Mobile</dt><dd className="col-7"><a href={`tel:${b.mobileNumber}`}>{b.mobileNumber}</a></dd>
                  <dt className="col-5 text-muted fw-normal">Email</dt><dd className="col-7">{b.customerEmail ?? '-'}</dd>
                </dl>
              </div>
              <div className="col-12">
                <h6 className="section-title">Payment</h6>
                <div className="row g-2 text-center">
                  <div className="col-4"><MoneyBox label="Total" value={money(b.totalAmount)} /></div>
                  <div className="col-4"><MoneyBox label="Advance" value={money(b.advanceAmount)} className="text-success" /></div>
                  <div className="col-4"><MoneyBox label="Remaining" value={money(b.remainingAmount)} className="text-danger" /></div>
                </div>
                <div className="small text-muted mt-2">Payment status: <strong>{b.paymentStatus}</strong></div>
              </div>
              <div className="col-12">
                <h6 className="section-title">Notes</h6>
                <p className="mb-0 notes-text">{b.notes?.trim() ? b.notes : '-'}</p>
              </div>
              <div className="col-12 small text-muted">
                Created: {dateTimeText(b.createdDate)}
                {b.modifiedDate && <span> &nbsp;|&nbsp; Last modified: {dateTimeText(b.modifiedDate)}</span>}
              </div>
            </div>
          </div>
          <div className="card-footer bg-white d-flex flex-wrap gap-2 no-print">
            {!isCancelled && (
              <>
                <Link to={`/bookings/${id}/edit`} className="btn btn-primary"><i className="bi bi-pencil"></i> Edit</Link>
                {b.status !== 'Completed' && (
                  <button type="button" className="btn btn-success" onClick={onComplete} disabled={busy}>
                    <i className="bi bi-check2-all"></i> Mark Completed
                  </button>
                )}
                <button type="button" className="btn btn-outline-danger" onClick={() => setShowCancel(true)} disabled={busy}>
                  <i className="bi bi-x-circle"></i> Cancel Booking
                </button>
              </>
            )}
            <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}>
              <i className="bi bi-printer"></i> Print
            </button>
            <Link to="/bookings" className="btn btn-light ms-auto">Back to list</Link>
          </div>
        </div>
      </div>

      <div className="col-lg-4 no-print">
        <div className="card border-0 shadow-sm">
          <div className="card-header bg-white fw-semibold"><i className="bi bi-calendar-day"></i> Other bookings on {eventDates(b)}</div>
          <ul className="list-group list-group-flush small">
            {data.sameDay.length === 0 && <li className="list-group-item text-muted">No other bookings on this date.</li>}
            {data.sameDay.map((o) => (
              <li key={o.id} className="list-group-item d-flex justify-content-between align-items-center">
                <span>
                  <Link to={`/bookings/${o.id}`}>{eventPeriod(o)}</Link><br />
                  <span className="text-muted">{o.customerName} - {o.eventName}</span>
                </span>
                <StatusBadge status={o.status} />
              </li>
            ))}
          </ul>
          <div className="card-body">
            <Link to={`/calendar?year=${start.year}&month=${start.month}`} className="btn btn-sm btn-outline-secondary w-100">
              <i className="bi bi-calendar3"></i> View in calendar
            </Link>
          </div>
        </div>
      </div>

      {/* Cancel booking dialog (with optional reason) */}
      <Modal show={showCancel} onHide={() => setShowCancel(false)} centered>
        <form onSubmit={(e) => { e.preventDefault(); void onCancel(); }}>
          <Modal.Header closeButton>
            <Modal.Title as="h5" className="text-danger"><i className="bi bi-x-circle"></i> Cancel Booking</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <p>
              Are you sure you want to cancel booking <strong>{b.bookingNumber}</strong> for <strong>{b.customerName}</strong> on{' '}
              <strong>{eventDates(b)}</strong>?
            </p>
            <p className="small text-muted">The time slot will become available for other bookings. This cannot be undone.</p>
            <label htmlFor="reason" className="form-label">Reason (optional)</label>
            <input type="text" id="reason" name="reason" maxLength={200} className="form-control"
              placeholder="e.g. Customer postponed the event" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="light" onClick={() => setShowCancel(false)}>No, keep booking</Button>
            <Button variant="danger" type="submit">Yes, cancel booking</Button>
          </Modal.Footer>
        </form>
      </Modal>
    </div>
  );
}
