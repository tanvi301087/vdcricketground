import { apiClient, cleanParams } from './apiClient';
import type { CalendarDayDetails, CalendarMonth, CalendarYear } from '../types/api';

export const calendarService = {
  month: (year: number | null, month: number | null) =>
    apiClient.get<CalendarMonth>('/calendar/month', { params: cleanParams({ year, month }) }).then((r) => r.data),
  year: (year: number | null) =>
    apiClient.get<CalendarYear>('/calendar/year', { params: cleanParams({ year }) }).then((r) => r.data),
  day: (date: string) => apiClient.get<CalendarDayDetails>('/calendar/day', { params: { date } }).then((r) => r.data),
};
