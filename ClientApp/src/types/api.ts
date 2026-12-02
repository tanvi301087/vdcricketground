// Types matching the .NET API responses (PartyPlotBooking/Api/ApiDtos.cs).
// Dates are "yyyy-MM-dd"; date-times are local "yyyy-MM-ddTHH:mm:ss" (no time zone), exactly as stored.

export type BookingStatus = 'Pending' | 'Confirmed' | 'Completed' | 'Cancelled';
export const BOOKING_STATUSES: BookingStatus[] = ['Pending', 'Confirmed', 'Completed', 'Cancelled'];

export type DayState = 'Available' | 'Booked' | 'Pending' | 'Cancelled';

/** ISO date "2026-12-04". */
export type IsoDate = string;
/** Local date-time "2026-12-04T10:00:00". */
export type IsoDateTime = string;

export interface User {
  id: number;
  fullName: string;
  email: string;
  username: string;
  roles: string[];
}

export interface Paged<T> {
  items: T[];
  pageIndex: number;
  totalPages: number;
  totalCount: number;
  firstItem: number;
  lastItem: number;
}

/** Successful create/update/delete/cancel: the record plus the confirmation message for the admin. */
export interface CommandResponse<T> {
  data: T;
  message: string | null;
}

export interface LookupItem {
  id: number;
  text: string;
}

export interface CustomerListItem {
  id: number;
  customerName: string;
  mobileNumber: string;
  email: string | null;
  city: string | null;
  createdDate: IsoDateTime;
  bookingCount: number;
}

export interface Customer {
  id: number;
  customerName: string;
  mobileNumber: string;
  email: string | null;
  address: string | null;
  city: string | null;
  createdDate: IsoDateTime;
  modifiedDate: IsoDateTime | null;
}

export interface CustomerDetails {
  customer: Customer;
  bookings: Booking[];
  activeBookings: number;
  totalAmount: number;
  advanceAmount: number;
  remainingAmount: number;
}

/** Fields sent when creating or updating a customer. */
export interface CustomerInput {
  customerName: string;
  mobileNumber: string;
  email: string | null;
  address: string | null;
  city: string | null;
}

export interface Booking {
  id: number;
  bookingNumber: string;
  customerId: number;
  customerName: string;
  mobileNumber: string;
  customerEmail: string | null;
  eventName: string;
  startDateTime: IsoDateTime;
  endDateTime: IsoDateTime;
  /** First calendar day of the event. */
  startDate: IsoDate;
  /** Last calendar day the event occupies (an event ending exactly at midnight ends the day before). */
  endDate: IsoDate;
  isMultiDay: boolean;
  numberOfDays: number;
  totalAmount: number;
  advanceAmount: number;
  remainingAmount: number;
  paymentStatus: string;
  status: BookingStatus;
  notes: string | null;
  createdDate: IsoDateTime;
  modifiedDate: IsoDateTime | null;
}

export interface BookingDetails {
  booking: Booking;
  sameDay: Booking[];
}

/** Fields sent when creating or updating a booking (matches BookingFormViewModel). */
export interface BookingInput {
  customerId: number;
  eventName: string;
  startDate: IsoDate;
  /** "HH:mm:ss" */
  startTime: string;
  endDate: IsoDate;
  endTime: string;
  totalAmount: number;
  advanceAmount: number;
  status: BookingStatus;
  notes: string | null;
}

export interface AvailabilityBooking {
  id: number;
  bookingNumber: string;
  customer: string | null;
  eventName: string;
  time: string;
  status: string;
  overlaps: boolean;
}

export interface AvailabilityResult {
  available: boolean | null;
  message: string;
  bookings: AvailabilityBooking[];
}

export interface MonthlySummaryRow {
  month: number;
  monthName: string;
  bookings: number;
  cancelled: number;
  amount: number;
  advance: number;
}

export interface Dashboard {
  totalCustomers: number;
  totalBookings: number;
  todayBookings: number;
  upcomingBookings: number;
  completedBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  confirmedBookings: number;
  totalBookingAmount: number;
  totalAdvanceReceived: number;
  totalRemainingAmount: number;
  chartYear: number;
  monthlySummary: MonthlySummaryRow[];
  todayList: Booking[];
  recentBookings: Booking[];
  upcomingList: Booking[];
}

export interface CalendarSlot {
  bookingId: number;
  status: BookingStatus;
  /** Part of the event on this day, e.g. "10 AM–2 PM", "From 10 AM", "All day", "Until 2 PM". */
  text: string;
  /** Tooltip: "Wedding: 04 Dec 2026, 10:00 AM - 02:00 PM". */
  title: string;
  customerName: string;
  isMultiDay: boolean;
}

export interface CalendarDay {
  date: IsoDate;
  inCurrentMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  state: DayState;
  stateText: string;
  activeCount: number;
  hasMultiple: boolean;
  slots: CalendarSlot[];
}

export interface YearMonth {
  year: number;
  month: number;
}

export interface CalendarMonth {
  year: number;
  month: number;
  title: string;
  previous: YearMonth;
  next: YearMonth;
  bookedDays: number;
  pendingDays: number;
  availableDays: number;
  multipleBookingDays: number;
  activeBookings: number;
  weeks: CalendarDay[][];
  upcomingBookings: Booking[];
}

export interface MiniMonth {
  year: number;
  month: number;
  title: string;
  bookedCount: number;
  weeks: CalendarDay[][];
}

export interface CalendarYear {
  year: number;
  bookedDays: number;
  pendingDays: number;
  months: MiniMonth[];
}

export interface DayBooking {
  booking: Booking;
  slotText: string;
}

export interface CalendarDayDetails {
  date: IsoDate;
  isPast: boolean;
  stateText: 'Available' | 'Booked' | 'Pending';
  activeCount: number;
  bookings: DayBooking[];
}

export type ReportType = 'daily' | 'monthly' | 'datewise' | 'customer' | 'status' | 'payment';

export const REPORT_TYPES: { key: ReportType; name: string }[] = [
  { key: 'daily', name: 'Daily Booking Report' },
  { key: 'monthly', name: 'Monthly Booking Report' },
  { key: 'datewise', name: 'Date-wise Booking Report' },
  { key: 'customer', name: 'Customer-wise Booking Report' },
  { key: 'status', name: 'Booking Status Report' },
  { key: 'payment', name: 'Payment Report' },
];

export interface ReportFilter {
  type: ReportType;
  fromDate: IsoDate | null;
  toDate: IsoDate | null;
  month: string | null;
  customer: string | null;
  status: BookingStatus | null;
}

export interface CustomerSummaryRow {
  customerName: string;
  mobileNumber: string;
  totalBookings: number;
  cancelledBookings: number;
  totalAmount: number;
  advanceAmount: number;
  remainingAmount: number;
}

export interface StatusSummaryRow {
  status: BookingStatus;
  count: number;
  totalAmount: number;
  advanceAmount: number;
  remainingAmount: number;
}

export interface Report {
  filter: ReportFilter;
  title: string;
  periodText: string;
  generatedAt: IsoDateTime;
  rows: Booking[];
  customerSummary: CustomerSummaryRow[];
  statusSummary: StatusSummaryRow[];
  countedBookings: number;
  totalAmount: number;
  totalAdvance: number;
  totalRemaining: number;
  totalsExcludeCancelled: boolean;
}
