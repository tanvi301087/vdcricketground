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
  /** Everything received so far (sum of the booking's payments). Same value as receivedAmount. */
  advanceAmount: number;
  receivedAmount: number;
  remainingAmount: number;
  /** Unpaid / Partially Paid / Paid */
  paymentStatus: string;
  groundType: GroundType;
  groundTypeText: string;
  /** Names of the people who received this booking's payments, e.g. "Ramesh, Suresh". */
  receivedBy: string | null;
  status: BookingStatus;
  notes: string | null;
  createdDate: IsoDateTime;
  modifiedDate: IsoDateTime | null;
}

export interface BookingDetails {
  booking: Booking;
  sameDay: Booking[];
  payments: Payment[];
}

// ---------------- Payments, expenses, ledger (docs/FINANCE_DESIGN.md) ----------------

export type GroundType = 'FullGround' | 'SmallGround' | 'Both';
export const GROUND_TYPES: { value: GroundType; label: string }[] = [
  { value: 'FullGround', label: 'Full Ground' }, { value: 'SmallGround', label: 'Small Ground' }, { value: 'Both', label: 'Both' },
];
export type PaymentMode = 'Cash' | 'Online' | 'BankTransfer' | 'Other';
export const PAYMENT_MODES: { value: PaymentMode; label: string }[] = [
  { value: 'Cash', label: 'Cash' }, { value: 'Online', label: 'Online' }, { value: 'BankTransfer', label: 'Bank Transfer' }, { value: 'Other', label: 'Other' },
];
export type PaymentStatusKey = 'Unpaid' | 'PartiallyPaid' | 'Paid';
export const PAYMENT_STATUSES: { value: PaymentStatusKey; label: string }[] = [
  { value: 'Unpaid', label: 'Unpaid' }, { value: 'PartiallyPaid', label: 'Partially Paid' }, { value: 'Paid', label: 'Paid' },
];
export type TransactionType = 'Debit' | 'Credit';

export interface Payment {
  id: number;
  receiptNumber: string;
  bookingId: number;
  customerId: number;
  kind: 'Advance' | 'Collection' | 'Refund';
  paymentDate: IsoDate;
  amount: number;
  paymentMode: PaymentMode;
  paymentModeText: string;
  referenceNumber: string | null;
  receivedBy: string;
  notes: string | null;
  isVoided: boolean;
  voidedReason: string | null;
  voidedAt: IsoDateTime | null;
  voidedBy: string | null;
  createdDate: IsoDateTime;
  createdBy: string;
  modifiedDate: IsoDateTime | null;
  modifiedBy: string | null;
}

/** Sent to receive a payment, record a refund or correct a payment. */
export interface PaymentInput {
  amount: number;
  paymentDate: IsoDate;
  paymentMode: PaymentMode;
  referenceNumber: string | null;
  receivedBy: string;
  notes: string | null;
  /** Same id when a form is sent twice, so it can't be recorded twice. */
  requestId?: string;
}

export interface PaymentResult {
  booking: Booking;
  payment: Payment;
}

export interface PendingPayment {
  bookingId: number;
  bookingNumber: string;
  customerId: number;
  customerName: string;
  mobileNumber: string;
  eventName: string;
  bookingDate: IsoDateTime;
  eventDate: IsoDateTime;
  groundType: GroundType;
  groundTypeText: string;
  totalAmount: number;
  receivedAmount: number;
  pendingAmount: number;
  paymentStatus: PaymentStatusKey;
  paymentStatusText: string;
  status: BookingStatus;
}

export interface PendingList {
  items: PendingPayment[];
  count: number;
  totals: { totalAmount: number; receivedAmount: number; pendingAmount: number };
}

export interface ExpenseCategory {
  id: number;
  name: string;
  defaultType: TransactionType;
  isActive: boolean;
  entryCount: number;
}

export interface FinanceEntry {
  id: number;
  entryNumber: string;
  entryDate: IsoDate;
  categoryId: number;
  categoryName: string;
  description: string;
  amount: number;
  transactionType: TransactionType;
  paymentMode: PaymentMode;
  paymentModeText: string;
  referenceNumber: string | null;
  notes: string | null;
  isDeleted: boolean;
  deletedReason: string | null;
  deletedAt: IsoDateTime | null;
  deletedBy: string | null;
  createdDate: IsoDateTime;
  createdBy: string;
  modifiedDate: IsoDateTime | null;
  modifiedBy: string | null;
}

export interface FinanceEntryInput {
  entryDate: IsoDate;
  categoryId: number;
  description: string;
  amount: number;
  transactionType: TransactionType;
  paymentMode: PaymentMode;
  referenceNumber: string | null;
  notes: string | null;
  requestId?: string;
}

export interface FinanceEntryList {
  items: FinanceEntry[];
  count: number;
  totals: { debit: number; credit: number; net: number };
}

export interface AuditEntry {
  at: IsoDateTime;
  by: string;
  action: 'Create' | 'Update' | 'Void' | 'Delete' | 'Restore';
  changes: { field: string; before: string; after: string }[];
}

export interface LedgerRow {
  date: IsoDate;
  number: string;
  description: string;
  category: string;
  categoryKey: string;
  debit: number;
  credit: number;
  balance: number;
  source: 'Payment' | 'Refund' | 'Entry';
  sourceId: number;
  bookingId: number | null;
  bookingNumber: string | null;
  customerId: number | null;
  customerName: string | null;
  paymentMode: string;
  receivedBy: string | null;
}

export interface Ledger {
  openingBalance: number;
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
}

export interface Option { value: string; label: string }

export interface FinanceOptions {
  groundTypes: Option[];
  paymentModes: Option[];
  paymentStatuses: Option[];
  ledgerCategories: Option[];
}

export interface ReportColumn { key: string; label: string; type?: 'text' | 'money' | 'number' | 'date' }
export interface ReportSection { title: string; columns: ReportColumn[]; rows: Record<string, string | number | null>[]; totals?: Record<string, string | number | null> }
export interface FinanceReport {
  type: 'expenses' | 'collections' | 'pending' | 'pnl';
  title: string;
  periodText: string;
  filter: Record<string, string | null>;
  summary: { label: string; value: number | string; type?: 'money' | 'number' | 'text'; tone?: 'credit' | 'debit' | 'net' }[];
  sections: ReportSection[];
  note?: string;
}

export interface FinanceSummary {
  totalBookings: number;
  bookingRevenue: number;
  paymentsReceived: number;
  pendingPayments: number;
  totalExpenses: number;
  otherIncome: number;
  netCashFlow: number;
  monthly: { month: number; monthName: string; income: number; expenses: number }[];
  expenseCategories: { category: string; amount: number }[];
  collectionTrend: { date: IsoDate; collected: number }[];
  paymentStatus: { status: string; bookings: number }[];
  receivedVsPending: { received: number; pending: number };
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
  groundType: GroundType;
  /** Who received the advance (new bookings with an advance only), when and how. */
  paymentReceivedBy?: string | null;
  paymentDate?: IsoDate | null;
  paymentMode?: PaymentMode | null;
  paymentReference?: string | null;
  requestId?: string;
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
  finance: FinanceSummary;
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
  groundType: GroundType | null;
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
