import { describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../utils/dates';
import { bookingSchema, customerSchema, emptyCustomer, isEmailLike, loginSchema, type BookingValues } from './schemas';

const messages = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  Object.fromEntries((r.error?.issues ?? []).map((i) => [String(i.path[0]), i.message]));

describe('login schema', () => {
  it('requires both fields with the original messages', () => {
    const r = loginSchema.safeParse({ userNameOrEmail: ' ', password: '', rememberMe: false });
    expect(messages(r)).toEqual({
      userNameOrEmail: 'Please enter your username or email.',
      password: 'Please enter your password.',
    });
  });
});

describe('customer schema', () => {
  it('requires name and mobile', () => {
    expect(messages(customerSchema.safeParse(emptyCustomer))).toEqual({
      customerName: 'Please enter the customer name.',
      mobileNumber: 'Please enter the mobile number.',
    });
  });

  it('applies the mobile regex to the raw value (spaces are rejected, as before)', () => {
    const base = { ...emptyCustomer, customerName: 'A' };
    expect(customerSchema.safeParse({ ...base, mobileNumber: '9876543210' }).success).toBe(true);
    expect(customerSchema.safeParse({ ...base, mobileNumber: '+919876543210' }).success).toBe(true);
    expect(messages(customerSchema.safeParse({ ...base, mobileNumber: '98765 43210' })).mobileNumber).toBe(
      'Enter a valid mobile number (10 to 14 digits, optional +).',
    );
    expect(customerSchema.safeParse({ ...base, mobileNumber: '12345' }).success).toBe(false);
  });

  it('matches .NET EmailAddress rules', () => {
    expect(isEmailLike('a@b')).toBe(true);
    expect(isEmailLike('@b')).toBe(false);
    expect(isEmailLike('a@')).toBe(false);
    expect(isEmailLike('a@b@c')).toBe(false);
  });

  it('enforces string lengths with the ASP.NET message', () => {
    const r = customerSchema.safeParse({ ...emptyCustomer, customerName: 'x'.repeat(101), mobileNumber: '9876543210' });
    expect(messages(r).customerName).toBe('The field Customer Name must be a string with a maximum length of 100.');
  });
});

describe('booking schema', () => {
  const day = addDays(todayIso(), 5);
  const valid: BookingValues = {
    customerId: '1', eventName: 'Wedding', startDate: day, startTime: '10:00', endDate: day, endTime: '14:00',
    totalAmount: '1000', advanceAmount: '0', status: 'Confirmed', notes: '',
    groundType: 'FullGround', paymentReceivedBy: '', paymentDate: todayIso(), paymentMode: 'Cash', paymentReference: '',
  };
  const check = (patch: Partial<BookingValues>, isEdit = false) => messages(bookingSchema(isEdit).safeParse({ ...valid, ...patch }));

  it('accepts a valid booking', () => expect(check({})).toEqual({}));

  it('requires all fields with the original messages', () => {
    expect(check({ customerId: '', eventName: ' ', startDate: '', startTime: '', endDate: '', endTime: '', totalAmount: '', groundType: '' })).toEqual({
      customerId: 'Please select a customer.',
      groundType: 'Please select the ground type.',
      eventName: 'Please enter the event name or type.',
      startDate: 'Please select the event start date.',
      startTime: 'Please enter the start time.',
      endDate: 'Please select the event end date.',
      endTime: 'Please enter the end time.',
      totalAmount: 'Please enter the total amount.',
    });
  });

  it('rejects advance greater than total', () => {
    expect(check({ advanceAmount: '2000' }).advanceAmount).toBe('Advance payment cannot be greater than the total amount.');
  });

  it('needs who received an advance on a new booking, but not when editing', () => {
    expect(check({ advanceAmount: '500' }).paymentReceivedBy).toBe('Please enter who received the payment.');
    expect(check({ advanceAmount: '500', paymentReceivedBy: 'Ramesh' })).toEqual({});
    expect(check({ advanceAmount: '500', paymentReceivedBy: 'Ramesh', paymentMode: 'Cheque' }).paymentMode).toBe('Please select a valid payment mode.');
    expect(check({ advanceAmount: '500' }, true)).toEqual({});
  });

  it('rejects zero total and negative advance', () => {
    expect(check({ totalAmount: '0' }).totalAmount).toBe('Total amount must be greater than zero.');
    expect(check({ advanceAmount: '-1' }).advanceAmount).toBe('Advance amount cannot be negative.');
  });

  it('rejects end before start and explains past-midnight events', () => {
    expect(check({ endTime: '09:00' }).endTime).toMatch(/^End time must be later than start time\./);
    expect(check({ endDate: addDays(day, -1) }).endDate).toBe('Event end date cannot be before the start date.');
  });

  it('allows multi-day and overnight events up to 31 days', () => {
    expect(check({ endDate: addDays(day, 2) })).toEqual({});
    expect(check({ startTime: '20:00', endDate: addDays(day, 1), endTime: '02:00' })).toEqual({});
    expect(check({ endDate: addDays(day, 31), endTime: '10:00' })).toEqual({});
    expect(check({ endDate: addDays(day, 31), endTime: '10:01' }).endDate).toBe('An event cannot be longer than 31 days.');
  });

  it('allows past start dates, so older bookings can be entered', () => {
    const past = addDays(todayIso(), -400);
    expect(check({ startDate: past, endDate: past })).toEqual({});
  });
});
