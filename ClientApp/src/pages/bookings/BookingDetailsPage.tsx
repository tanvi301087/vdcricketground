import { useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { Link, useParams } from 'react-router';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { PaymentDialog, ReasonDialog, type PaymentDialogMode } from '../../components/finance/PaymentDialog';
import { bookingService } from '../../services/bookingService';
import { financeService } from '../../services/financeService';
import { PAYMENT_MODES, type Payment, type PaymentMode } from '../../types/api';
import { parseParts, todayIso } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { date, dateTimeText, dayDateTime, eventDates, eventPeriod, money, paymentBadgeClass } from '../../utils/format';

export function BookingDetailsPage() {
  const id = Number(useParams().id);
  const confirm = useConfirm();
  const flash = useFlash();
  const { data, loading, error, reload } = useApiQuery(() => bookingService.get(id), [id]);
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ mode: PaymentDialogMode; payment?: Payment } | null>(null);
  const [voiding, setVoiding] = useState<Payment | null>(null);
  const [refund, setRefund] = useState({ amount: '', receivedBy: '', paymentDate: todayIso(), paymentMode: 'Cash' as PaymentMode, referenceNumber: '' });
  const [cancelError, setCancelError] = useState('');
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
    const refundAmount = Number(refund.amount || 0);
    if (refundAmount > 0 && !refund.receivedBy.trim()) { setCancelError('Please enter who paid out the refund.'); return; }
    if (refundAmount > b.receivedAmount) { setCancelError(`A refund cannot be more than the amount received (${money(b.receivedAmount)}).`); return; }
    setShowCancel(false);
    setCancelError('');
    await runAction(() => bookingService.cancel(id, reason.trim() || null, refundAmount > 0
      ? { amount: refundAmount, receivedBy: refund.receivedBy.trim(), paymentDate: refund.paymentDate, paymentMode: refund.paymentMode,
          referenceNumber: refund.referenceNumber.trim() || null, notes: 'Refund on cancellation' }
      : null));
    setReason('');
    setRefund({ amount: '', receivedBy: '', paymentDate: todayIso(), paymentMode: 'Cash', referenceNumber: '' });
  };

  const target = { bookingId: b.id, bookingNumber: b.bookingNumber, customerName: b.customerName,
    totalAmount: b.totalAmount, receivedAmount: b.receivedAmount, pendingAmount: b.remainingAmount };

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
                  <dt className="col-5 text-muted fw-normal">Ground</dt><dd className="col-7 fw-semibold" id="groundType">{b.groundTypeText}</dd>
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
                  <div className="col-4"><MoneyBox label="Received" value={money(b.receivedAmount)} className="text-success" /></div>
                  <div className="col-4"><MoneyBox label="Pending" value={money(b.remainingAmount)} className="text-danger" /></div>
                </div>
                <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                  <span className="small text-muted">Payment status:</span>
                  <span id="paymentStatus" className={paymentBadgeClass(b.paymentStatus)}>{b.paymentStatus}</span>
                  <span className="ms-auto d-flex gap-2 no-print">
                    {!isCancelled && b.remainingAmount > 0 && (
                      <button type="button" className="btn btn-sm btn-success" onClick={() => setDialog({ mode: 'receive' })}>
                        <i className="bi bi-cash-coin"></i> Receive Payment
                      </button>
                    )}
                    {b.receivedAmount > 0 && (
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setDialog({ mode: 'refund' })}>
                        <i className="bi bi-arrow-counterclockwise"></i> Record Refund
                      </button>
                    )}
                  </span>
                </div>
              </div>
              <div className="col-12">
                <h6 className="section-title d-flex">Payment History <Link to={`/ledger?bookingId=${id}`} className="ms-auto small fw-normal no-print" id="bookingLedgerLink"><i className="bi bi-journal-text"></i> Booking ledger</Link></h6>
                <PaymentsTable payments={data.payments}
                  onEdit={(p) => setDialog({ mode: 'edit', payment: p })} onVoid={(p) => setVoiding(p)} />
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
            <a href={`/api/bookings/${id}/receipt`} target="_blank" rel="noopener" className="btn btn-outline-primary" id="bookingReceipt">
              <i className="bi bi-file-earmark-pdf"></i> Booking Receipt
            </a>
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
            {b.receivedAmount > 0 && (
              <div className="border rounded p-2 mt-3">
                <div className="small mb-2">
                  {money(b.receivedAmount)} has been received. It stays as income unless you record a refund here (optional).
                </div>
                <div className="row g-2">
                  <div className="col-6">
                    <label htmlFor="refundAmount" className="form-label small mb-1">Refund amount (₹)</label>
                    <input id="refundAmount" type="number" step="0.01" min="0" className="form-control form-control-sm" value={refund.amount}
                      onChange={(e) => setRefund({ ...refund, amount: e.target.value })} />
                  </div>
                  <div className="col-6">
                    <label htmlFor="refundBy" className="form-label small mb-1">Paid out by</label>
                    <input id="refundBy" className="form-control form-control-sm" maxLength={100} value={refund.receivedBy}
                      onChange={(e) => setRefund({ ...refund, receivedBy: e.target.value })} />
                  </div>
                  <div className="col-6">
                    <label htmlFor="refundDate" className="form-label small mb-1">Refund date</label>
                    <input id="refundDate" type="date" className="form-control form-control-sm" value={refund.paymentDate}
                      onChange={(e) => setRefund({ ...refund, paymentDate: e.target.value })} />
                  </div>
                  <div className="col-6">
                    <label htmlFor="refundMode" className="form-label small mb-1">Mode</label>
                    <select id="refundMode" className="form-select form-select-sm" value={refund.paymentMode}
                      onChange={(e) => setRefund({ ...refund, paymentMode: e.target.value as PaymentMode })}>
                      {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}
            {cancelError && <div className="alert alert-danger py-2 small mt-2 mb-0">{cancelError}</div>}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="light" onClick={() => setShowCancel(false)}>No, keep booking</Button>
            <Button variant="danger" type="submit">Yes, cancel booking</Button>
          </Modal.Footer>
        </form>
      </Modal>

      {dialog && (
        <PaymentDialog show mode={dialog.mode} target={target} payment={dialog.payment} onHide={() => setDialog(null)}
          onSaved={(_r, message) => { setDialog(null); if (message) flash.success(message); reload(); }} />
      )}
      <ReasonDialog show={!!voiding} title={`Void payment ${voiding?.receiptNumber ?? ''}`} confirmText="Void payment"
        message="The payment stays in the history marked as voided, and the booking's balance is recalculated."
        onHide={() => setVoiding(null)}
        onConfirm={async (why) => {
          try {
            const r = await financeService.voidPayment(voiding!.id, why);
            if (r.message) flash.success(r.message);
          } catch (e) {
            flash.error(isApiError(e) ? e.message : 'The payment could not be voided.');
          }
          setVoiding(null);
          reload();
        }} />
    </div>
  );
}

/** Every payment of a booking, oldest first; voided ones stay visible, crossed out. */
function PaymentsTable({ payments, onEdit, onVoid }: { payments: Payment[]; onEdit: (p: Payment) => void; onVoid: (p: Payment) => void }) {
  if (payments.length === 0) return <p className="text-muted small mb-0">No payments recorded yet.</p>;
  return (
    <div className="table-responsive">
      <table className="table table-sm align-middle mb-0" id="paymentHistory">
        <thead className="table-light">
          <tr><th>Receipt</th><th>Date</th><th>Type</th><th>Mode</th><th>Reference</th><th>Received by</th><th className="text-end">Amount</th><th className="no-print"></th></tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className={p.isVoided ? 'text-muted text-decoration-line-through' : ''}
              title={p.isVoided ? `Voided by ${p.voidedBy}: ${p.voidedReason}` : p.notes ?? undefined}>
              <td className="text-nowrap">{p.receiptNumber}</td>
              <td className="text-nowrap">{date(p.paymentDate)}</td>
              <td>{p.kind === 'Refund' ? <span className="badge bg-danger-subtle text-danger">Refund</span> : p.kind}{p.isVoided && <span className="badge bg-secondary ms-1">Voided</span>}</td>
              <td>{p.paymentModeText}</td>
              <td>{p.referenceNumber ?? ''}</td>
              <td>{p.receivedBy}</td>
              <td className={`text-end text-nowrap fw-semibold ${p.kind === 'Refund' ? 'text-danger' : ''}`}>{p.kind === 'Refund' ? '-' : ''}{money(p.amount)}</td>
              <td className="text-end text-nowrap no-print">
                <a href={`/api/payments/${p.id}/receipt`} target="_blank" rel="noopener" className="btn btn-sm btn-link p-0 me-2" title="Receipt (PDF)">
                  <i className="bi bi-receipt"></i>
                </a>
                {!p.isVoided && (
                  <>
                    <button type="button" className="btn btn-sm btn-link p-0 me-2" title="Edit payment" onClick={() => onEdit(p)}><i className="bi bi-pencil"></i></button>
                    <button type="button" className="btn btn-sm btn-link p-0 text-danger" title="Void payment" onClick={() => onVoid(p)}><i className="bi bi-slash-circle"></i></button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
