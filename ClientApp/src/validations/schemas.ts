// Client-side validation. Each rule and message mirrors the server (DataAnnotations on the C# models
// and the BookingService rules), so the admin sees the same text before and after the migration.
// The server still validates everything; these rules only give instant feedback.
import { z } from 'zod';
import { daysBetween, isValidIsoDate } from '../utils/dates';
import { PAYMENT_MODES } from '../types/api';

/** ASP.NET's default [StringLength] message. */
const maxLen = (label: string, max: number) => `The field ${label} must be a string with a maximum length of ${max}.`;

/** Same rule as .NET [EmailAddress]: exactly one "@", not first or last. */
export function isEmailLike(value: string): boolean {
  const at = value.indexOf('@');
  return at > 0 && at === value.lastIndexOf('@') && at !== value.length - 1;
}

// ---------------- Login ----------------
export const loginSchema = z.object({
  userNameOrEmail: z.string().trim().min(1, 'Please enter your username or email.'),
  password: z.string().min(1, 'Please enter your password.'),
  rememberMe: z.boolean(),
});
export type LoginValues = z.infer<typeof loginSchema>;

// ---------------- Customer ----------------
export const MOBILE_REGEX = /^\+?[0-9]{10,14}$/;

export const customerSchema = z.object({
  customerName: z
    .string()
    .refine((v) => v.trim().length > 0, 'Please enter the customer name.')
    .refine((v) => v.length <= 100, maxLen('Customer Name', 100)),
  mobileNumber: z
    .string()
    .refine((v) => v.trim().length > 0, 'Please enter the mobile number.')
    .refine((v) => v.trim() === '' || MOBILE_REGEX.test(v), 'Enter a valid mobile number (10 to 14 digits, optional +).')
    .refine((v) => v.length <= 15, maxLen('Mobile Number', 15)),
  email: z
    .string()
    .refine((v) => v.trim() === '' || isEmailLike(v.trim()), 'Enter a valid email address.')
    .refine((v) => v.length <= 100, maxLen('Email Address', 100)),
  city: z.string().refine((v) => v.length <= 50, maxLen('City', 50)),
  address: z.string().refine((v) => v.length <= 250, maxLen('Address', 250)),
});
export type CustomerValues = z.infer<typeof customerSchema>;

export const emptyCustomer: CustomerValues = { customerName: '', mobileNumber: '', email: '', city: '', address: '' };

// ---------------- Booking ----------------
export const MAX_EVENT_DAYS = 31;
const MAX_AMOUNT = 999999999;

const isNumber = (v: string) => v.trim() !== '' && Number.isFinite(Number(v));

/**
 * Form values are kept as strings (exactly what the inputs hold) and converted when sending.
 * On a new booking the advance becomes the first payment record, so who received it, when and how are needed.
 */
export function bookingSchema(isEdit = false) {
  return z
    .object({
      customerId: z.string().min(1, 'Please select a customer.'),
      eventName: z
        .string()
        .refine((v) => v.trim().length > 0, 'Please enter the event name or type.')
        .refine((v) => v.length <= 100, maxLen('Event Name / Type', 100)),
      startDate: z.string().refine(isValidIsoDate, 'Please select the event start date.'),
      startTime: z.string().min(1, 'Please enter the start time.'),
      endDate: z.string().refine(isValidIsoDate, 'Please select the event end date.'),
      endTime: z.string().min(1, 'Please enter the end time.'),
      totalAmount: z
        .string()
        .refine((v) => v.trim() !== '', 'Please enter the total amount.')
        .refine((v) => v.trim() === '' || isNumber(v), 'The field Total Amount (₹) must be a number.')
        .refine(
          (v) => !isNumber(v) || (Number(v) >= 1 && Number(v) <= MAX_AMOUNT),
          'Total amount must be greater than zero.',
        ),
      advanceAmount: z
        .string()
        .refine((v) => v.trim() === '' || isNumber(v), 'The field Advance Amount (₹) must be a number.')
        .refine(
          (v) => !isNumber(v) || (Number(v) >= 0 && Number(v) <= MAX_AMOUNT),
          'Advance amount cannot be negative.',
        ),
      status: z.enum(['Pending', 'Confirmed', 'Completed']),
      notes: z.string().refine((v) => v.length <= 500, maxLen('Notes', 500)),
      groundType: z.string().refine((v) => ['FullGround', 'SmallGround', 'Both'].includes(v), 'Please select the ground type.'),
      paymentReceivedBy: z.string().refine((v) => v.length <= 100, 'The name can be at most 100 characters.'),
      paymentDate: z.string(),
      paymentMode: z.string(),
      paymentReference: z.string().refine((v) => v.length <= 100, 'The reference number can be at most 100 characters.'),
    })
    .superRefine((v, ctx) => {
      // Same business rules and messages as BookingService.ValidateAsync.
      // Past dates are allowed, so older bookings can be entered.
      if (isValidIsoDate(v.startDate) && isValidIsoDate(v.endDate)) {
        if (v.endDate < v.startDate) {
          ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Event end date cannot be before the start date.' });
        } else if (v.startTime && v.endTime) {
          const start = `${v.startDate}T${v.startTime}`;
          const end = `${v.endDate}T${v.endTime}`;
          if (end <= start) {
            ctx.addIssue({
              code: 'custom',
              path: ['endTime'],
              message:
                'End time must be later than start time. For an event that ends after midnight, set the end date to the next day.',
            });
          } else {
            const days = daysBetween(v.startDate, v.endDate);
            const longer = days > MAX_EVENT_DAYS || (days === MAX_EVENT_DAYS && v.endTime > v.startTime);
            if (longer)
              ctx.addIssue({
                code: 'custom',
                path: ['endDate'],
                message: `An event cannot be longer than ${MAX_EVENT_DAYS} days.`,
              });
          }
        }
      }

      if (!isEdit && isNumber(v.totalAmount) && isNumber(v.advanceAmount) && Number(v.advanceAmount) > Number(v.totalAmount))
        ctx.addIssue({
          code: 'custom',
          path: ['advanceAmount'],
          message: 'Advance payment cannot be greater than the total amount.',
        });

      // Advance on a new booking: same rules as the server's payment fields.
      if (!isEdit && isNumber(v.advanceAmount) && Number(v.advanceAmount) > 0) {
        if (!v.paymentReceivedBy.trim())
          ctx.addIssue({ code: 'custom', path: ['paymentReceivedBy'], message: 'Please enter who received the payment.' });
        if (!isValidIsoDate(v.paymentDate))
          ctx.addIssue({ code: 'custom', path: ['paymentDate'], message: 'Please enter a valid payment date.' });
        if (!PAYMENT_MODES.some((m) => m.value === v.paymentMode))
          ctx.addIssue({ code: 'custom', path: ['paymentMode'], message: 'Please select a valid payment mode.' });
      }
    });
}
export type BookingValues = z.infer<ReturnType<typeof bookingSchema>>;

// ---------------- Cancel booking ----------------
export const cancelSchema = z.object({
  reason: z.string().max(200, 'Reason can be at most 200 characters.'),
});
