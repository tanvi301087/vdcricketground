import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { CalendarLegend, DAY_CLASS, dayHandlers, dayNumber, dayTooltip } from '../../components/calendar/CalendarParts';
import { DayBookingsModal } from '../../components/calendar/DayBookingsModal';
import { ErrorPanel, Spinner, StatusBadge } from '../../components/common/Feedback';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { useQueryParams } from '../../hooks/useQueryParams';
import { calendarService } from '../../services/calendarService';
import { eventDates, eventTimes } from '../../utils/format';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** /calendar?year=2026&month=12: colour-coded month view (the client's main screen). */
export function CalendarMonthPage() {
  usePageTitle('Booking Calendar');
  const { getInt, key } = useQueryParams();
  const navigate = useNavigate();
  const [openDate, setOpenDate] = useState<string | null>(null);
  const { data, loading, error, reload } = useApiQuery(() => calendarService.month(getInt('year'), getInt('month')), [key]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  return (
    <>
      {/* Toolbar */}
      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body d-flex flex-wrap align-items-center gap-2">
          <div className="btn-group">
            <Link className="btn btn-outline-secondary" to={`/calendar?year=${data.previous.year}&month=${data.previous.month}`} title="Previous month">
              <i className="bi bi-chevron-left"></i>
            </Link>
            <Link className="btn btn-outline-secondary" to="/calendar">Today</Link>
            <Link className="btn btn-outline-secondary" to={`/calendar?year=${data.next.year}&month=${data.next.month}`} title="Next month">
              <i className="bi bi-chevron-right"></i>
            </Link>
          </div>
          <h2 className="h4 mb-0 mx-2">{data.title}</h2>
          <input type="month" id="monthPicker" className="form-control form-control-sm w-auto" aria-label="Jump to month"
            value={`${data.year}-${pad(data.month)}`}
            onChange={(e) => {
              if (!e.target.value) return;
              const [y, m] = e.target.value.split('-');
              navigate(`/calendar?year=${y}&month=${Number(m)}`);
            }} />
          <div className="ms-auto d-flex gap-2">
            <Link to={`/calendar/year?year=${data.year}`} className="btn btn-outline-primary"><i className="bi bi-grid-3x3-gap"></i> Year View</Link>
            <Link to="/bookings/new" className="btn btn-primary"><i className="bi bi-plus-lg"></i> New Booking</Link>
          </div>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-xl-9">
          <CalendarLegend />

          <div className="row g-2 mb-3">
            <div className="col-6 col-md-3"><div className="mini-stat border-danger"><strong>{data.bookedDays}</strong><span>Booked days</span></div></div>
            <div className="col-6 col-md-3"><div className="mini-stat border-warning"><strong>{data.pendingDays}</strong><span>Pending days</span></div></div>
            <div className="col-6 col-md-3"><div className="mini-stat border-success"><strong>{data.availableDays}</strong><span>Available days left</span></div></div>
            <div className="col-6 col-md-3"><div className="mini-stat border-dark"><strong>{data.multipleBookingDays}</strong><span>Days with multiple bookings</span></div></div>
          </div>

          <div className="card border-0 shadow-sm" style={{ opacity: loading ? 0.6 : 1 }}>
            <div className="table-responsive">
              <table className="calendar-table">
                <thead>
                  <tr>{DAY_NAMES.map((d) => <th key={d}>{d}</th>)}</tr>
                </thead>
                <tbody>
                  {data.weeks.map((week, wi) => (
                    <tr key={wi}>
                      {week.map((day) => {
                        const classes = ['cal-day', DAY_CLASS[day.state],
                          day.inCurrentMonth ? '' : 'other-month', day.isToday ? 'is-today' : '', day.isPast ? 'is-past' : '']
                          .filter(Boolean).join(' ');
                        return (
                          <td key={day.date} className={classes} title={dayTooltip(day)} {...dayHandlers(day, setOpenDate)}>
                            <div className="cal-day-head">
                              <span className="cal-date">{dayNumber(day)}</span>
                              {day.hasMultiple && <span className="badge rounded-pill text-bg-dark" title="Multiple bookings">{day.activeCount}</span>}
                            </div>
                            <div className="cal-state">{day.stateText}</div>
                            {day.slots.slice(0, 2).map((s) => (
                              <div key={s.bookingId} className={`cal-slot slot-${s.status.toLowerCase()} ${s.isMultiDay ? 'slot-multiday' : ''}`} title={s.title}>
                                {s.text}
                                <span className="d-none d-xxl-inline"> · {s.customerName}</span>
                              </div>
                            ))}
                            {day.slots.length > 2 && <div className="cal-more">+{day.slots.length - 2} more</div>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="small text-muted mt-2"><i className="bi bi-hand-index"></i> Click any date to see its bookings or add a new booking.</p>
        </div>

        {/* Upcoming bookings */}
        <div className="col-xl-3">
          <div className="card border-0 shadow-sm">
            <div className="card-header bg-white fw-semibold"><i className="bi bi-calendar-week"></i> Upcoming Bookings</div>
            <div className="list-group list-group-flush">
              {data.upcomingBookings.length === 0 && <div className="list-group-item text-muted small">No upcoming bookings.</div>}
              {data.upcomingBookings.map((b) => (
                <Link key={b.id} to={`/bookings/${b.id}`} className="list-group-item list-group-item-action">
                  <div className="d-flex justify-content-between">
                    <strong className="small">{eventDates(b)}</strong>
                    <StatusBadge status={b.status} />
                  </div>
                  <div className="small">{b.customerName}</div>
                  <div className="small text-muted">{b.eventName} · {eventTimes(b)}</div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>

      <DayBookingsModal date={openDate} onClose={() => setOpenDate(null)} />
    </>
  );
}
