import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { bookingService } from '../../services/bookingService';
import type { AvailabilityResult } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';

interface AvailabilityPanelProps {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  excludeId: number | null;
}

interface Checked {
  key: string;
  result: AvailabilityResult | null; // null = the check failed
}

/** Right-hand "Date Availability" card: checks the selected period live as the admin types (300 ms debounce). */
export function AvailabilityPanel({ startDate, startTime, endDate, endTime, excludeId }: AvailabilityPanelProps) {
  const [checked, setChecked] = useState<Checked | null>(null);
  const canCheck = isValidIsoDate(startDate);
  const query = {
    startDate,
    startTime: startTime || null,
    endDate: isValidIsoDate(endDate) ? endDate : null,
    endTime: endTime || null,
    excludeId,
  };
  const key = JSON.stringify(query);

  useEffect(() => {
    if (!isValidIsoDate(JSON.parse(key).startDate)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      bookingService
        .availability(JSON.parse(key), controller.signal)
        .then((result) => setChecked({ key, result }))
        .catch(() => {
          if (!controller.signal.aborted) setChecked({ key, result: null });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  const current = checked?.key === key ? checked : null;

  let statusClass = 'alert alert-light mb-3';
  let statusContent: React.ReactNode = 'Select a date and time to check availability.';
  if (canCheck && !current) statusContent = 'Checking availability…';
  if (canCheck && current && current.result === null) {
    statusClass = 'alert alert-warning mb-3';
    statusContent = 'Could not check availability right now. It will still be checked when you save.';
  }
  const result = canCheck ? current?.result ?? null : null;
  if (result) {
    const a = result.available;
    statusClass = 'alert mb-3 ' + (a === true ? 'alert-success' : a === false ? 'alert-danger' : 'alert-info');
    const icon = a === true ? 'bi-check-circle-fill' : a === false ? 'bi-x-octagon-fill' : 'bi-info-circle-fill';
    statusContent = (
      <>
        <i className={`bi ${icon}`}></i> {result.message}
      </>
    );
  }

  return (
    <div className="card border-0 shadow-sm availability-card sticky-xl-top">
      <div className="card-header bg-white fw-semibold"><i className="bi bi-calendar2-check"></i> Date Availability</div>
      <div className="card-body">
        <div id="availabilityStatus" className={statusClass} aria-live="polite">{statusContent}</div>
        <h6 className="small text-muted text-uppercase mb-2">Other bookings on the selected date(s)</h6>
        <ul id="availabilityList" className="list-group list-group-flush small">
          {result && result.bookings.length === 0 && (
            <li className="list-group-item px-0 text-muted">No other bookings on this date.</li>
          )}
          {result?.bookings.map((b) => (
            <li key={b.id} className={`list-group-item px-2 ${b.overlaps ? 'overlap' : ''}`}>
              <div className="d-flex justify-content-between">
                <strong>{b.time}</strong>
                <span className={`badge ${b.status === 'Pending' ? 'text-bg-warning' : 'text-bg-primary'}`}>{b.status}</span>
              </div>
              <div>{b.customer} - {b.eventName}</div>
              <div className="text-muted">
                {b.bookingNumber}
                {b.overlaps && <> · <span className="text-danger fw-semibold">Overlaps</span></>}
              </div>
            </li>
          ))}
        </ul>
        <Link to="/calendar" target="_blank" className="btn btn-sm btn-outline-secondary w-100 mt-3">
          <i className="bi bi-calendar3"></i> Open calendar in new tab
        </Link>
      </div>
    </div>
  );
}
