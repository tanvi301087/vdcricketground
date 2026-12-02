import type { KeyboardEvent } from 'react';
import type { CalendarDay, DayState } from '../../types/api';
import { date as fmtDate } from '../../utils/format';
import { parseParts } from '../../utils/dates';

/** CSS class per day state (colours defined in site.css). */
export const DAY_CLASS: Record<DayState, string> = {
  Available: 'day-available',
  Booked: 'day-booked',
  Pending: 'day-pending',
  Cancelled: 'day-cancelled',
};

export const dayNumber = (d: CalendarDay) => parseParts(d.date).day;

/** Click or Enter/Space opens the day popup (keyboard accessible, as before). */
export function dayHandlers(day: CalendarDay, onOpen: (date: string) => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'data-day': day.date,
    onClick: () => onOpen(day.date),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen(day.date);
      }
    },
  };
}

export function dayTooltip(day: CalendarDay, withCountWord = true): string {
  const count = day.activeCount > 0 ? (withCountWord ? ` (${day.activeCount} booking(s))` : ` (${day.activeCount})`) : '';
  return `${fmtDate(day.date)}: ${day.stateText}${count}`;
}

export function CalendarLegend({ multiAsDot = false }: { multiAsDot?: boolean }) {
  return (
    <div className={`d-flex flex-wrap gap-3 align-items-center ${multiAsDot ? 'mb-3' : 'mb-2'} small`}>
      <span className="legend"><span className="legend-box day-available"></span> Available</span>
      <span className="legend"><span className="legend-box day-booked"></span> Booked</span>
      <span className="legend"><span className="legend-box day-pending"></span> Pending</span>
      <span className="legend"><span className="legend-box day-cancelled"></span> Cancelled (free again)</span>
      {multiAsDot ? (
        <span className="legend"><span className="legend-box day-booked multi-dot"></span> Multiple bookings</span>
      ) : (
        <span className="legend"><span className="badge rounded-pill text-bg-dark">2</span> Multiple bookings</span>
      )}
    </div>
  );
}
