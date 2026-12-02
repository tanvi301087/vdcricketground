import { Modal } from 'react-bootstrap';
import { Link } from 'react-router';
import { useApiQuery } from '../../hooks/useApiQuery';
import { calendarService } from '../../services/calendarService';
import { eventDates, longDateFullMonth, money, time } from '../../utils/format';
import { ErrorPanel, Spinner, StatusBadge } from '../common/Feedback';

const STATE_BADGE: Record<string, string> = {
  Booked: 'text-bg-danger',
  Pending: 'text-bg-warning',
  Available: 'text-bg-success',
};

/** Popup shown when a calendar date is clicked: every booking on that day + "Book this date". */
export function DayBookingsModal({ date, onClose }: { date: string | null; onClose: () => void }) {
  return (
    <Modal show={date !== null} onHide={onClose} size="lg" centered scrollable id="dayModal">
      <Modal.Body className="p-0" id="dayModalBody">
        {date && <DayBookingsContent date={date} onClose={onClose} />}
      </Modal.Body>
    </Modal>
  );
}

function DayBookingsContent({ date, onClose }: { date: string; onClose: () => void }) {
  const { data, loading, error, reload } = useApiQuery(() => calendarService.day(date), [date]);

  if (error) return <div className="p-3"><ErrorPanel error={error} onRetry={reload} /></div>;
  if (loading || !data) return <Spinner />;

  const hasCancelled = data.bookings.some((b) => b.booking.status === 'Cancelled');

  return (
    <>
      <div className="modal-header">
        <div>
          <h5 className="modal-title mb-0">{longDateFullMonth(data.date)}</h5>
          <span className={`badge ${STATE_BADGE[data.stateText]} mt-1`}>{data.stateText}</span>
          {data.activeCount > 1 && <span className="badge text-bg-dark mt-1 ms-1">{data.activeCount} bookings</span>}
        </div>
        <button type="button" className="btn-close" aria-label="Close" onClick={onClose}></button>
      </div>

      <div className="p-3">
        {data.bookings.length === 0 ? (
          <div className="text-center py-4">
            <i className="bi bi-calendar-check text-success display-5"></i>
            <p className="fs-5 mt-2 mb-1">This date is <strong className="text-success">available</strong>.</p>
            <p className="text-muted">No bookings on this date.</p>
          </div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table align-middle mb-0">
                <thead className="table-light">
                  <tr><th>Time</th><th>Customer</th><th>Event</th><th className="text-end">Amount</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {data.bookings.map(({ booking: b, slotText }) => (
                    <tr key={b.id} className={b.status === 'Cancelled' ? 'row-cancelled' : ''}>
                      <td className="text-nowrap">
                        {b.isMultiDay ? (
                          <>
                            <span className="fw-semibold">{slotText}</span><br />
                            <small className="text-muted">{eventDates(b)} ({b.numberOfDays} days)</small>
                          </>
                        ) : (
                          <>
                            <span className="fw-semibold">{time(b.startDateTime)}</span><br />
                            <small className="text-muted">to {time(b.endDateTime)}</small>
                          </>
                        )}
                      </td>
                      <td>
                        {b.customerName}<br />
                        <a href={`tel:${b.mobileNumber}`} className="small text-decoration-none"><i className="bi bi-telephone"></i> {b.mobileNumber}</a>
                      </td>
                      <td>{b.eventName}<br /><small className="text-muted">{b.bookingNumber}</small></td>
                      <td className="text-end text-nowrap">
                        {money(b.totalAmount)}<br />
                        <small className="text-muted">Due: {money(b.remainingAmount)}</small>
                      </td>
                      <td><StatusBadge status={b.status} /></td>
                      <td><Link to={`/bookings/${b.id}`} className="btn btn-sm btn-outline-secondary" onClick={onClose}>View</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasCancelled && (
              <p className="small text-muted mt-2 mb-0">Cancelled bookings are shown for reference only and do not block the time slot.</p>
            )}
          </>
        )}
      </div>

      <div className="modal-footer">
        <Link to={`/bookings?date=${data.date}`} className="btn btn-light" onClick={onClose}>Open in booking list</Link>
        {!data.isPast && (
          <Link to={`/bookings/new?date=${data.date}`} className="btn btn-primary" onClick={onClose}>
            <i className="bi bi-plus-lg"></i> {data.activeCount > 0 ? 'Add booking for another time slot' : 'Book this date'}
          </Link>
        )}
      </div>
    </>
  );
}
