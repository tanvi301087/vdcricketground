import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { GROUND_TYPES, PAYMENT_MODES, type BookingInput, type BookingStatus, type LookupItem, type PaymentMode, type GroundType } from '../../types/api';
import { newRequestId } from '../../services/financeService';
import { addDays, daysBetween, isValidIsoDate, toApiTime } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { applyServerErrors } from '../../utils/forms';
import { bookingSchema, type BookingValues } from '../../validations/schemas';
import { FieldError, FormErrorSummary } from '../common/Feedback';
import { AvailabilityPanel } from './AvailabilityPanel';

const FIELDS = [
  'customerId', 'eventName', 'startDate', 'startTime', 'endDate', 'endTime',
  'totalAmount', 'advanceAmount', 'status', 'notes',
  'groundType', 'paymentReceivedBy', 'paymentDate', 'paymentMode', 'paymentReference',
] as const;

const EVENT_TYPES = [
  'Wedding', 'Wedding Reception', 'Engagement', 'Birthday Party', 'Anniversary',
  'Garba / Navratri', 'Corporate Event', 'Religious Function',
];

interface BookingFormProps {
  bookingId: number | null;
  initialValues: BookingValues;
  customers: LookupItem[];
  onSubmit: (input: BookingInput) => Promise<void>;
  submitLabel: string;
  cancelTo: string;
}

/** Create/Edit booking form (port of Bookings/_Form.cshtml + booking-form.js). */
export function BookingForm({ bookingId, initialValues, customers, onSubmit, submitLabel, cancelTo }: BookingFormProps) {
  const isEdit = bookingId !== null;
  const schema = useMemo(() => bookingSchema(isEdit), [isEdit]);
  // One id per form: if the same submit reaches the server twice, the advance is recorded only once.
  const [requestId] = useState(newRequestId);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [customerFilter, setCustomerFilter] = useState('');
  const [datesChanged, setDatesChanged] = useState(false);
  const [lastStart, setLastStart] = useState(initialValues.startDate);

  const { register, handleSubmit, setError, setValue, getValues, control, formState: { errors, isSubmitting } } =
    useForm<BookingValues>({ resolver: zodResolver(schema), defaultValues: initialValues });

  const [startDate, startTime, endDate, endTime, total, advance] = useWatch({
    control,
    name: ['startDate', 'startTime', 'endDate', 'endTime', 'totalAmount', 'advanceAmount'],
  });

  // ---------- Remaining amount = Total - Advance (live) ----------
  // On edit, "advance" holds what has been received so far (from the booking's payments; read-only here).
  const totalNum = parseFloat(total) || 0;
  const advanceNum = parseFloat(advance) || 0;
  const remaining = (totalNum - advanceNum).toFixed(2);
  const advanceTooHigh = !isEdit && advanceNum > totalNum;
  const totalBelowReceived = isEdit && totalNum < advanceNum;

  // ---------- Duration hint under the dates ----------
  let durationHint: React.ReactNode =
    'For a one-day event keep the same start and end date. For an event over several days (or one that ends after midnight), choose a later end date.';
  if (datesChanged && isValidIsoDate(startDate) && isValidIsoDate(endDate)) {
    const days = daysBetween(startDate, endDate);
    if (days < 0) durationHint = <span className="text-danger">End date cannot be before the start date.</span>;
    else if (days === 0) durationHint = 'One-day event.';
    else if (days === 1 && startTime && endTime && endTime <= startTime) durationHint = 'Event runs overnight and ends the next day.';
    else durationHint = <>Multi-day event: <strong>{days + 1} days</strong>.</>;
  }

  // ---------- End date follows start date (keeps the event length) ----------
  const startDateField = register('startDate', {
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const newStart = e.target.value;
      setDatesChanged(true);
      if (!isValidIsoDate(newStart)) return;
      const currentEnd = getValues('endDate');
      if (!isValidIsoDate(currentEnd) || !isValidIsoDate(lastStart)) {
        setValue('endDate', newStart);
      } else {
        const length = Math.max(0, daysBetween(lastStart, currentEnd));
        setValue('endDate', addDays(newStart, length));
      }
      setLastStart(newStart);
    },
  });

  // ---------- Customer dropdown filter ----------
  const term = customerFilter.trim().toLowerCase();
  const visibleIds = new Set((term ? customers.filter((c) => c.text.toLowerCase().includes(term)) : customers).map((c) => c.id));
  const onFilterChange = (value: string) => {
    setCustomerFilter(value);
    const t = value.trim().toLowerCase();
    const current = customers.find((c) => String(c.id) === getValues('customerId'));
    const currentVisible = current && (!t || current.text.toLowerCase().includes(t));
    const first = customers.find((c) => c.text.toLowerCase().includes(t));
    if (t && first && !currentVisible) setValue('customerId', String(first.id));
  };

  const statuses: BookingStatus[] = isEdit ? ['Confirmed', 'Pending', 'Completed'] : ['Confirmed', 'Pending'];

  const submit = async (v: BookingValues) => {
    setFormErrors([]);
    try {
      await onSubmit({
        customerId: Number(v.customerId),
        eventName: v.eventName.trim(),
        startDate: v.startDate,
        startTime: toApiTime(v.startTime),
        endDate: v.endDate,
        endTime: toApiTime(v.endTime),
        totalAmount: Number(v.totalAmount),
        advanceAmount: isEdit || v.advanceAmount.trim() === '' ? 0 : Number(v.advanceAmount),
        status: v.status,
        notes: v.notes.trim() === '' ? null : v.notes,
        groundType: v.groundType as GroundType,
        ...(!isEdit && Number(v.advanceAmount) > 0
          ? {
              paymentReceivedBy: v.paymentReceivedBy.trim(),
              paymentDate: v.paymentDate,
              paymentMode: v.paymentMode as PaymentMode,
              paymentReference: v.paymentReference.trim() || null,
            }
          : {}),
        requestId,
      });
    } catch (e) {
      if (isApiError(e)) {
        setFormErrors(applyServerErrors(e, setError, FIELDS));
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  const cls = (name: keyof BookingValues, base = 'form-control') => `${base} ${errors[name] ? 'is-invalid' : ''}`;

  return (
    <form onSubmit={handleSubmit(submit)} id="bookingForm" noValidate>
      <div className="row g-3">
        {/* Left: form fields */}
        <div className="col-xl-8">
          <div className="card border-0 shadow-sm">
            <div className="card-body">
              <FormErrorSummary errors={formErrors} />

              <h6 className="section-title">1. Customer</h6>
              <div className="row g-3 mb-4">
                <div className="col-md-8">
                  <label htmlFor="CustomerId" className="form-label required">Customer</label>
                  <input type="text" id="customerFilter" className="form-control form-control-sm mb-1"
                    placeholder="Type to filter customers by name or mobile…" value={customerFilter}
                    onChange={(e) => onFilterChange(e.target.value)} aria-label="Filter customers" />
                  <select id="CustomerId" className={cls('customerId', 'form-select')} {...register('customerId')}>
                    <option value="">-- Select customer --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={String(c.id)} hidden={!visibleIds.has(c.id)}>{c.text}</option>
                    ))}
                  </select>
                  <FieldError message={errors.customerId?.message} />
                </div>
                <div className="col-md-4 d-flex align-items-end">
                  <Link to="/customers/new?returnTo=booking" className="btn btn-outline-success w-100">
                    <i className="bi bi-person-plus"></i> New Customer
                  </Link>
                </div>
              </div>

              <h6 className="section-title">2. Event &amp; Date</h6>
              <div className="row g-3 mb-4">
                <div className="col-md-8">
                  <label htmlFor="EventName" className="form-label required">Event Name / Type</label>
                  <input id="EventName" className={cls('eventName')} list="eventTypes" maxLength={100}
                    placeholder="e.g. Wedding Reception, Birthday Party" {...register('eventName')} />
                  <datalist id="eventTypes">
                    {EVENT_TYPES.map((t) => <option key={t} value={t}></option>)}
                  </datalist>
                  <FieldError message={errors.eventName?.message} />
                </div>
                <div className="col-md-4">
                  <label htmlFor="GroundType" className="form-label required">Ground Type</label>
                  <select id="GroundType" className={cls('groundType', 'form-select')} {...register('groundType')}>
                    <option value="">-- Select ground --</option>
                    {GROUND_TYPES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                  </select>
                  <FieldError message={errors.groundType?.message} />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="StartDate" className="form-label required">Event Start Date</label>
                  <input id="StartDate" type="date" className={cls('startDate')} {...startDateField} />
                  <FieldError message={errors.startDate?.message} />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="StartTime" className="form-label required">Start Time</label>
                  <input id="StartTime" type="time" className={cls('startTime')}
                    {...register('startTime', { onChange: () => setDatesChanged(true) })} />
                  <FieldError message={errors.startTime?.message} />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="EndDate" className="form-label required">Event End Date</label>
                  <input id="EndDate" type="date" className={cls('endDate')}
                    {...register('endDate', { onChange: () => setDatesChanged(true) })} />
                  <FieldError message={errors.endDate?.message} />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="EndTime" className="form-label required">End Time</label>
                  <input id="EndTime" type="time" className={cls('endTime')}
                    {...register('endTime', { onChange: () => setDatesChanged(true) })} />
                  <FieldError message={errors.endTime?.message} />
                </div>
                <div className="col-12">
                  <div id="durationText" className="form-text"><i className="bi bi-info-circle"></i> {durationHint}</div>
                </div>
              </div>

              <h6 className="section-title">3. Payment</h6>
              <div className="row g-3 mb-4">
                <div className="col-md-4">
                  <label htmlFor="TotalAmount" className="form-label required">Total Amount (₹)</label>
                  <input id="TotalAmount" type="number" step="0.01" min="0" className={cls('totalAmount')} {...register('totalAmount')} />
                  <FieldError message={errors.totalAmount?.message} />
                </div>
                {isEdit ? (
                  <div className="col-md-4">
                    <label htmlFor="ReceivedAmount" className="form-label">Received So Far (₹)</label>
                    <input id="ReceivedAmount" type="text" className="form-control bg-light" readOnly value={advanceNum.toFixed(2)} />
                    <div className="form-text">Add money with <strong>Receive Payment</strong> on the booking page.</div>
                  </div>
                ) : (
                  <div className="col-md-4">
                    <label htmlFor="AdvanceAmount" className="form-label">Advance Amount (₹)</label>
                    <input id="AdvanceAmount" type="number" step="0.01" min="0"
                      className={`form-control ${errors.advanceAmount || advanceTooHigh ? 'is-invalid' : ''}`} {...register('advanceAmount')} />
                    {errors.advanceAmount ? (
                      <FieldError message={errors.advanceAmount.message} />
                    ) : (
                      advanceTooHigh && <div id="advanceError" className="text-danger small">Advance payment cannot be greater than the total amount.</div>
                    )}
                  </div>
                )}
                <div className="col-md-4">
                  <label htmlFor="remainingAmount" className="form-label">{isEdit ? 'Pending Amount (₹)' : 'Remaining Amount (₹)'}</label>
                  <input type="text" id="remainingAmount" className={`form-control fw-semibold bg-light ${advanceTooHigh || totalBelowReceived ? 'text-danger' : ''}`}
                    readOnly value={remaining} />
                  <div className="form-text">
                    {totalBelowReceived ? <span className="text-danger">Total can't be less than the amount already received.</span> : 'Calculated automatically.'}
                  </div>
                </div>

                {/* A new booking's advance is saved as its first payment record. */}
                {!isEdit && advanceNum > 0 && (
                  <>
                    <div className="col-md-4">
                      <label htmlFor="PaymentReceivedBy" className="form-label required">Payment Received By</label>
                      <input id="PaymentReceivedBy" className={cls('paymentReceivedBy')} maxLength={100}
                        placeholder="Name of the person who received it" {...register('paymentReceivedBy')} />
                      <FieldError message={errors.paymentReceivedBy?.message} />
                    </div>
                    <div className="col-6 col-md-3">
                      <label htmlFor="PaymentDate" className="form-label required">Payment Date</label>
                      <input id="PaymentDate" type="date" className={cls('paymentDate')} {...register('paymentDate')} />
                      <FieldError message={errors.paymentDate?.message} />
                    </div>
                    <div className="col-6 col-md-2">
                      <label htmlFor="PaymentMode" className="form-label required">Payment Mode</label>
                      <select id="PaymentMode" className={cls('paymentMode', 'form-select')} {...register('paymentMode')}>
                        {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </select>
                      <FieldError message={errors.paymentMode?.message} />
                    </div>
                    <div className="col-md-3">
                      <label htmlFor="PaymentReference" className="form-label">Reference No. (optional)</label>
                      <input id="PaymentReference" className={cls('paymentReference')} maxLength={100}
                        placeholder="UPI / cheque no." {...register('paymentReference')} />
                      <FieldError message={errors.paymentReference?.message} />
                    </div>
                  </>
                )}
              </div>

              <h6 className="section-title">4. Status &amp; Notes</h6>
              <div className="row g-3">
                <div className="col-md-4">
                  <label htmlFor="Status" className="form-label">Booking Status</label>
                  <select id="Status" className={cls('status', 'form-select')} {...register('status')}>
                    {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <div className="form-text">Pending bookings also hold the time slot.</div>
                  <FieldError message={errors.status?.message} />
                </div>
                <div className="col-md-8">
                  <label htmlFor="Notes" className="form-label">Notes</label>
                  <textarea id="Notes" className={cls('notes')} rows={3} maxLength={500}
                    placeholder="Decoration, catering, guests count, special requests…" {...register('notes')}></textarea>
                  <FieldError message={errors.notes?.message} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: live availability */}
        <div className="col-xl-4">
          <AvailabilityPanel startDate={startDate} startTime={startTime} endDate={endDate} endTime={endTime} excludeId={bookingId} />
        </div>
      </div>

      <div className="d-flex gap-2 mt-3">
        <button type="submit" className="btn btn-primary btn-lg" disabled={isSubmitting}>
          {isSubmitting ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-check2-circle"></i>} {submitLabel}
        </button>
        <Link to={cancelTo} className="btn btn-light btn-lg">Cancel</Link>
      </div>
    </form>
  );
}
