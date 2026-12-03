import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
import { BookingForm } from '../../components/bookings/BookingForm';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { useQueryParams } from '../../hooks/useQueryParams';
import { bookingService } from '../../services/bookingService';
import { customerService } from '../../services/customerService';
import { isValidIsoDate, splitDateTime, todayIso } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import type { BookingValues } from '../../validations/schemas';

/** /bookings/new?customerId=5&date=2026-12-25 */
export function BookingCreatePage() {
  usePageTitle('New Booking');
  const navigate = useNavigate();
  const flash = useFlash();
  const { get } = useQueryParams();
  const customers = useApiQuery(() => customerService.lookup(), []);

  if (customers.error) return <ErrorPanel error={customers.error} onRetry={customers.reload} />;
  if (customers.loading || !customers.data) return <Spinner />;

  const dateParam = get('date');
  const day = isValidIsoDate(dateParam) ? dateParam : todayIso();
  const initial: BookingValues = {
    customerId: get('customerId') ?? '',
    eventName: '',
    startDate: day,
    startTime: '',
    endDate: day,
    endTime: '',
    totalAmount: '',
    advanceAmount: '0',
    status: 'Confirmed',
    notes: '',
    groundType: '',   // required: the admin chooses
    paymentReceivedBy: '',
    paymentDate: todayIso(),
    paymentMode: 'Cash',
    paymentReference: '',
  };

  return (
    <BookingForm
      bookingId={null}
      initialValues={initial}
      customers={customers.data}
      submitLabel="Save Booking"
      cancelTo="/bookings"
      onSubmit={async (input) => {
        const result = await bookingService.create(input);
        flash.success(result.message ?? 'Booking created.', `/bookings/${result.data.id}`);
        navigate(`/bookings/${result.data.id}`);
      }}
    />
  );
}

/** /bookings/:id/edit */
export function BookingEditPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const flash = useFlash();
  const flashError = flash.error;
  const booking = useApiQuery(() => bookingService.get(id), [id]);
  const customers = useApiQuery(() => customerService.lookup(), []);
  usePageTitle(booking.data ? `Edit Booking ${booking.data.booking.bookingNumber}` : 'Edit Booking');

  const b = booking.data?.booking;

  // Same rule as before: cancelled bookings open their details page with a message instead.
  useEffect(() => {
    if (b?.status === 'Cancelled') {
      flashError('Cancelled bookings cannot be edited. Please create a new booking instead.', `/bookings/${id}`);
      navigate(`/bookings/${id}`, { replace: true });
    }
  }, [b?.status, flashError, id, navigate]);

  const error = booking.error ?? customers.error;
  if (error) return <ErrorPanel error={error} onRetry={() => { booking.reload(); customers.reload(); }} />;
  if (!b || !customers.data || b.status === 'Cancelled') return <Spinner />;

  const start = splitDateTime(b.startDateTime);
  const end = splitDateTime(b.endDateTime);
  const initial: BookingValues = {
    customerId: String(b.customerId),
    eventName: b.eventName,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    totalAmount: b.totalAmount.toFixed(2),
    advanceAmount: b.receivedAmount.toFixed(2),
    status: b.status,
    notes: b.notes ?? '',
    groundType: b.groundType,
    paymentReceivedBy: '',
    paymentDate: todayIso(),
    paymentMode: 'Cash',
    paymentReference: '',
  };

  return (
    <BookingForm
      bookingId={id}
      initialValues={initial}
      customers={customers.data}
      submitLabel="Save Changes"
      cancelTo={`/bookings/${id}`}
      onSubmit={async (input) => {
        try {
          const result = await bookingService.update(id, input);
          flash.success(result.message ?? 'Booking updated successfully.', `/bookings/${id}`);
          navigate(`/bookings/${id}`);
        } catch (e) {
          // 409: the booking was cancelled meanwhile -> details page with the message (as before).
          if (isApiError(e) && e.status === 409) {
            flash.error(e.message, `/bookings/${id}`);
            navigate(`/bookings/${id}`);
            return;
          }
          throw e;
        }
      }}
    />
  );
}
