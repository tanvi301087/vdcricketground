import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { RequireAuth, safeReturnUrl } from '../routes/RequireAuth';
import { addDays, todayIso } from '../utils/dates';
import type { BookingValues } from '../validations/schemas';
import { BookingForm } from './bookings/BookingForm';
import { Pagination } from './common/Pagination';

// ---- module mocks ----
const auth = { status: 'anonymous' as 'loading' | 'authenticated' | 'anonymous', roles: [] as string[] };
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ status: auth.status, hasRole: (...r: string[]) => r.some((x) => auth.roles.includes(x)) }),
}));
vi.mock('../services/bookingService', () => ({
  bookingService: { availability: vi.fn().mockResolvedValue({ available: true, message: 'Available', bookings: [] }) },
}));

describe('Pagination', () => {
  it('keeps the current filters and only changes the page', () => {
    render(
      <MemoryRouter initialEntries={['/bookings?search=ram&status=Pending&page=2']}>
        <Pagination paging={{ pageIndex: 2, totalPages: 3, totalCount: 25, firstItem: 11, lastItem: 20 }} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Showing/).textContent).toBe('Showing 11 to 20 of 25 records');
    expect(screen.getByRole('link', { name: '3' })).toHaveAttribute('href', '/bookings?search=ram&status=Pending&page=3');
    expect(screen.getByRole('link', { name: '2' })).toHaveAttribute('aria-current', 'page');
  });

  it('hides page links when there is one page', () => {
    render(
      <MemoryRouter>
        <Pagination paging={{ pageIndex: 1, totalPages: 1, totalCount: 3, firstItem: 1, lastItem: 3 }} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});

describe('RequireAuth (protected routes)', () => {
  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<div>login page</div>} />
          <Route path="/bookings" element={<RequireAuth roles={['Admin']}><div>secret bookings</div></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );

  it('sends anonymous users to login', () => {
    auth.status = 'anonymous';
    auth.roles = [];
    renderAt('/bookings');
    expect(screen.getByText('login page')).toBeInTheDocument();
  });

  it('blocks users without the role', () => {
    auth.status = 'authenticated';
    auth.roles = ['Viewer'];
    renderAt('/bookings');
    expect(screen.queryByText('secret bookings')).toBeNull();
  });

  it('shows the page to admins', () => {
    auth.status = 'authenticated';
    auth.roles = ['Admin'];
    renderAt('/bookings');
    expect(screen.getByText('secret bookings')).toBeInTheDocument();
  });

  it('only accepts local return URLs', () => {
    expect(safeReturnUrl('/bookings?x=1')).toBe('/bookings?x=1');
    expect(safeReturnUrl('https://evil.example')).toBe('/');
    expect(safeReturnUrl('//evil.example')).toBe('/');
    expect(safeReturnUrl(null)).toBe('/');
  });
});

describe('BookingForm', () => {
  const day = addDays(todayIso(), 3);
  const initial: BookingValues = {
    customerId: '', eventName: '', startDate: day, startTime: '', endDate: day, endTime: '',
    totalAmount: '', advanceAmount: '0', status: 'Confirmed', notes: '',
    groundType: '', paymentReceivedBy: '', paymentDate: todayIso(), paymentMode: 'Cash', paymentReference: '',
  };
  const customers = [
    { id: 1, text: 'Ramesh Patel (9876543210)' },
    { id: 2, text: 'Sita Sharma (9123456780)' },
  ];
  const renderForm = (onSubmit = vi.fn().mockResolvedValue(undefined)) =>
    render(
      <MemoryRouter>
        <BookingForm bookingId={null} initialValues={initial} customers={customers} onSubmit={onSubmit} submitLabel="Save Booking" cancelTo="/bookings" />
      </MemoryRouter>,
    );

  it('calculates the remaining amount and warns when advance exceeds total', async () => {
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Total Amount/), '1000');
    await user.clear(screen.getByLabelText(/Advance Amount/));
    await user.type(screen.getByLabelText(/Advance Amount/), '250');
    expect(screen.getByLabelText(/Remaining Amount/)).toHaveValue('750.00');
    await user.clear(screen.getByLabelText(/Advance Amount/));
    await user.type(screen.getByLabelText(/Advance Amount/), '2000');
    expect(screen.getByText('Advance payment cannot be greater than the total amount.')).toBeInTheDocument();
  });

  it('moves the end date with the start date (keeping the event length)', async () => {
    renderForm();
    const user = userEvent.setup();
    const end = screen.getByLabelText('Event End Date');
    await user.clear(end);
    await user.type(end, addDays(day, 2));
    expect(screen.getByText(/Multi-day event:/)).toHaveTextContent('Multi-day event: 3 days.');
    const start = screen.getByLabelText('Event Start Date');
    await user.clear(start);
    await user.type(start, addDays(day, 5));
    expect(end).toHaveValue(addDays(day, 7));
  });

  it('filters the customer list and selects the first match', async () => {
    renderForm();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Filter customers'), 'sita');
    expect(screen.getByLabelText('Customer')).toHaveValue('2');
  });

  it('shows validation messages and does not submit an empty form', async () => {
    const onSubmit = vi.fn();
    renderForm(onSubmit);
    await userEvent.setup().click(screen.getByRole('button', { name: /Save Booking/ }));
    expect(await screen.findByText('Please select a customer.')).toBeInTheDocument();
    expect(screen.getByText('Please enter the event name or type.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits values converted for the API', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderForm(onSubmit);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Customer'), '1');
    await user.type(screen.getByLabelText('Event Name / Type'), 'Wedding');
    await user.type(screen.getByLabelText('Start Time'), '10:00');
    await user.type(screen.getByLabelText('End Time'), '14:00');
    await user.selectOptions(screen.getByLabelText('Ground Type'), 'SmallGround');
    await user.type(screen.getByLabelText(/Total Amount/), '5000');
    await user.click(screen.getByRole('button', { name: /Save Booking/ }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      customerId: 1, eventName: 'Wedding', startDate: day, startTime: '10:00:00', endDate: day, endTime: '14:00:00',
      totalAmount: 5000, advanceAmount: 0, status: 'Confirmed', notes: null, groundType: 'SmallGround',
    }));
  });

  it('requires a ground type, and who received an advance', async () => {
    const onSubmit = vi.fn();
    renderForm(onSubmit);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Total Amount/), '5000');
    await user.clear(screen.getByLabelText(/Advance Amount/));
    await user.type(screen.getByLabelText(/Advance Amount/), '1000');
    await user.click(screen.getByRole('button', { name: /Save Booking/ }));
    expect(await screen.findByText('Please select the ground type.')).toBeInTheDocument();
    expect(screen.getByText('Please enter who received the payment.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends the advance payment details with a new booking', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderForm(onSubmit);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Customer'), '1');
    await user.type(screen.getByLabelText('Event Name / Type'), 'Match');
    await user.selectOptions(screen.getByLabelText('Ground Type'), 'FullGround');
    await user.type(screen.getByLabelText('Start Time'), '10:00');
    await user.type(screen.getByLabelText('End Time'), '14:00');
    await user.type(screen.getByLabelText(/Total Amount/), '5000');
    await user.clear(screen.getByLabelText(/Advance Amount/));
    await user.type(screen.getByLabelText(/Advance Amount/), '1500');
    await user.type(screen.getByLabelText('Payment Received By'), 'Ramesh');
    await user.selectOptions(screen.getByLabelText('Payment Mode'), 'Online');
    await user.type(screen.getByLabelText(/Reference No/), 'UPI-1');
    await user.click(screen.getByRole('button', { name: /Save Booking/ }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      advanceAmount: 1500, groundType: 'FullGround', paymentReceivedBy: 'Ramesh', paymentMode: 'Online', paymentReference: 'UPI-1',
      paymentDate: todayIso(),
    }));
  });
});
