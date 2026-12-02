import { useState } from 'react';
import { Link } from 'react-router';
import { CalendarLegend, DAY_CLASS, dayHandlers, dayNumber, dayTooltip } from '../../components/calendar/CalendarParts';
import { DayBookingsModal } from '../../components/calendar/DayBookingsModal';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { useQueryParams } from '../../hooks/useQueryParams';
import { calendarService } from '../../services/calendarService';

/** /calendar/year?year=2026: all 12 months at a glance. */
export function CalendarYearPage() {
  const { getInt, key } = useQueryParams();
  const [openDate, setOpenDate] = useState<string | null>(null);
  const { data, loading, error, reload } = useApiQuery(() => calendarService.year(getInt('year')), [key]);
  usePageTitle(data ? `Booking Calendar - ${data.year}` : 'Booking Calendar');

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  return (
    <>
      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body d-flex flex-wrap align-items-center gap-2">
          <div className="btn-group">
            <Link className="btn btn-outline-secondary" to={`/calendar/year?year=${data.year - 1}`} title="Previous year"><i className="bi bi-chevron-left"></i></Link>
            <Link className="btn btn-outline-secondary" to="/calendar/year">This Year</Link>
            <Link className="btn btn-outline-secondary" to={`/calendar/year?year=${data.year + 1}`} title="Next year"><i className="bi bi-chevron-right"></i></Link>
          </div>
          <h2 className="h4 mb-0 mx-2">{data.year} at a glance</h2>
          <span className="small text-muted">{data.bookedDays} booked days · {data.pendingDays} pending days</span>
          <Link to="/calendar" className="btn btn-outline-primary ms-auto"><i className="bi bi-calendar3"></i> Month View</Link>
        </div>
      </div>

      <CalendarLegend multiAsDot />

      <div className="row g-3" style={{ opacity: loading ? 0.6 : 1 }}>
        {data.months.map((m) => (
          <div key={m.month} className="col-sm-6 col-lg-4 col-xxl-3">
            <div className="card border-0 shadow-sm h-100">
              <div className="card-header bg-white d-flex">
                <Link to={`/calendar?year=${m.year}&month=${m.month}`} className="fw-semibold text-decoration-none">{m.title}</Link>
                <span className="ms-auto small text-muted">{m.bookedCount} booked</span>
              </div>
              <div className="card-body p-2">
                <table className="mini-cal">
                  <thead><tr>{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <th key={i}>{d}</th>)}</tr></thead>
                  <tbody>
                    {m.weeks.map((week, wi) => (
                      <tr key={wi}>
                        {week.map((day) =>
                          !day.inCurrentMonth ? (
                            <td key={day.date}></td>
                          ) : (
                            <td key={day.date}>
                              <span
                                className={['mini-day', DAY_CLASS[day.state], day.isToday ? 'is-today' : '', day.isPast ? 'is-past' : '', day.hasMultiple ? 'multi-dot' : '']
                                  .filter(Boolean).join(' ')}
                                title={dayTooltip(day, false)}
                                {...dayHandlers(day, setOpenDate)}
                              >
                                {dayNumber(day)}
                              </span>
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ))}
      </div>

      <DayBookingsModal date={openDate} onClose={() => setOpenDate(null)} />
    </>
  );
}
