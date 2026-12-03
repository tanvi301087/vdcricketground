import { describe, expect, it } from 'vitest';
import type { Booking } from '../types/api';
import * as fmt from './format';
import { addDays, daysBetween, isValidIsoDate, splitDateTime, toApiTime } from './dates';

// Expected strings are the exact output of the C# Fmt helpers in the original app.

function booking(partial: Partial<Booking>): Booking {
  return {
    id: 1, bookingNumber: 'PPB-2026-0001', customerId: 1, customerName: 'Ramesh Patel', mobileNumber: '9876543210',
    customerEmail: null, eventName: 'Wedding', startDateTime: '2026-12-04T10:00:00', endDateTime: '2026-12-04T14:00:00',
    startDate: '2026-12-04', endDate: '2026-12-04', isMultiDay: false, numberOfDays: 1,
    totalAmount: 150000, advanceAmount: 50000, receivedAmount: 50000, remainingAmount: 100000, paymentStatus: 'Partially Paid',
    groundType: 'FullGround', groundTypeText: 'Full Ground', receivedBy: null,
    status: 'Confirmed', notes: null, createdDate: '2026-12-01T10:00:00', modifiedDate: null,
    ...partial,
  };
}

describe('format (parity with Fmt.cs)', () => {
  it('formats money with Indian grouping', () => {
    expect(fmt.money(150000)).toBe('₹ 1,50,000.00');
    expect(fmt.money(0)).toBe('₹ 0.00');
    expect(fmt.money(12345678.5)).toBe('₹ 1,23,45,678.50');
  });

  it('formats dates and times', () => {
    expect(fmt.date('2026-12-04')).toBe('04 Dec 2026');
    expect(fmt.date('2026-12-04T23:30:00')).toBe('04 Dec 2026');
    expect(fmt.time('2026-12-04T14:05:00')).toBe('02:05 PM');
    expect(fmt.time('00:00:00')).toBe('12:00 AM');
    expect(fmt.time('12:00')).toBe('12:00 PM');
    expect(fmt.dateTimeText('2026-12-04T09:15:00')).toBe('04 Dec 2026, 09:15 AM');
    expect(fmt.timeRange('2026-12-04T10:00:00', '2026-12-04T14:00:00')).toBe('10:00 AM - 02:00 PM');
  });

  it('formats one-day events', () => {
    const b = booking({});
    expect(fmt.eventDates(b)).toBe('04 Dec 2026');
    expect(fmt.eventTimes(b)).toBe('10:00 AM - 02:00 PM');
    expect(fmt.eventPeriod(b)).toBe('04 Dec 2026, 10:00 AM - 02:00 PM');
  });

  it('formats multi-day events', () => {
    const b = booking({
      endDateTime: '2026-12-06T14:00:00', endDate: '2026-12-06', isMultiDay: true, numberOfDays: 3,
    });
    expect(fmt.eventDates(b)).toBe('04 Dec - 06 Dec 2026');
    expect(fmt.eventTimes(b)).toBe('10:00 AM → 02:00 PM (3 days)');
    expect(fmt.eventPeriod(b)).toBe('04 Dec 2026, 10:00 AM → 06 Dec 2026, 02:00 PM');
  });

  it('shows both years when a multi-day event crosses a year', () => {
    const b = booking({
      startDateTime: '2026-12-31T18:00:00', startDate: '2026-12-31',
      endDateTime: '2027-01-01T02:00:00', endDate: '2027-01-01', isMultiDay: true, numberOfDays: 2,
    });
    expect(fmt.eventDates(b)).toBe('31 Dec 2026 - 01 Jan 2027');
  });

  it('formats long dates with weekday', () => {
    expect(fmt.dayDateTime('2026-12-04T10:00:00')).toBe('Fri, 04 Dec 2026, 10:00 AM');
    expect(fmt.longDate('2026-12-01')).toBe('Tuesday, 01 Dec 2026');
    expect(fmt.longDateFullMonth('2026-12-04')).toBe('Friday, 04 December 2026');
  });

  it('maps statuses to the same badge colours', () => {
    expect(fmt.statusBadgeClass('Confirmed')).toBe('badge text-bg-primary');
    expect(fmt.statusBadgeClass('Pending')).toBe('badge text-bg-warning');
    expect(fmt.statusBadgeClass('Completed')).toBe('badge text-bg-success');
    expect(fmt.statusBadgeClass('Cancelled')).toBe('badge text-bg-secondary');
  });
});

describe('dates (timezone-safe)', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('counts days between dates', () => {
    expect(daysBetween('2026-12-21', '2026-12-23')).toBe(2);
    expect(daysBetween('2026-12-23', '2026-12-21')).toBe(-2);
  });

  it('splits API date-times for form inputs without shifting the day', () => {
    expect(splitDateTime('2026-12-04T00:30:00')).toEqual({ date: '2026-12-04', time: '00:30' });
  });

  it('converts form times to API times', () => {
    expect(toApiTime('09:05')).toBe('09:05:00');
    expect(toApiTime('09:05:00')).toBe('09:05:00');
  });

  it('validates ISO dates', () => {
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('')).toBe(false);
  });
});
