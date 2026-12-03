/**
 * Party Plot Booking: end-to-end functional tests for the React frontend.
 * Ports every check of the original MVC test suite (56 checks) and adds React-specific checks.
 * Runs in order against ONE empty database: each test builds on the data created before it.
 */
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

// ---------- helpers ----------
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return iso(d);
};
const today = plus(0);

let page: Page;

async function login(p: Page, user = 'admin', password = 'Admin@123') {
  await p.fill('#UserNameOrEmail', user);
  await p.fill('#Password', password);
  await p.click('.login-card button[type=submit]');
}

async function createCustomer(name: string, mobile: string, city: string) {
  await page.goto('/customers/new');
  await page.fill('#CustomerName', name);
  await page.fill('#MobileNumber', mobile);
  await page.fill('#City', city);
  await page.click('main button[type=submit]');
  await page.waitForURL(/\/customers$/);
}

interface BookingArgs {
  customer: string;
  event: string;
  date: string;
  endDate?: string;
  start: string;
  end: string;
  total: number;
  advance: number;
  status?: 'Confirmed' | 'Pending';
  ground?: 'FullGround' | 'SmallGround' | 'Both';
  receivedBy?: string;
}

/** Fills and submits the New Booking form. Resolves when the details page or an error is shown. */
async function createBooking(b: BookingArgs) {
  await page.goto('/bookings/new');
  await page.waitForSelector('#CustomerId option:nth-child(2)', { state: 'attached' });
  const value = await page.evaluate(
    (c) => [...document.querySelectorAll<HTMLOptionElement>('#CustomerId option')].find((o) => o.text.includes(c))!.value,
    b.customer,
  );
  await page.selectOption('#CustomerId', value);
  await page.fill('#EventName', b.event);
  await page.selectOption('#GroundType', b.ground ?? 'FullGround');
  await page.fill('#StartDate', b.date);
  await page.fill('#EndDate', b.endDate ?? b.date);
  await page.fill('#StartTime', b.start);
  await page.fill('#EndTime', b.end);
  await page.fill('#TotalAmount', String(b.total));
  await page.fill('#AdvanceAmount', String(b.advance));
  if (b.advance > 0) await page.fill('#PaymentReceivedBy', b.receivedBy ?? 'Manager');
  if (b.status) await page.selectOption('#Status', b.status);
  await page.click('#bookingForm button[type=submit]');
  await Promise.race([
    page.waitForURL(/\/bookings\/\d+$/),
    page.locator('#bookingForm .alert-danger, #bookingForm .text-danger').first().waitFor(),
  ]);
}

const formText = () => page.locator('#bookingForm').innerText();

/** Calls the API from the logged-in browser session (sends the CSRF header like the app does). */
async function api(method: 'POST' | 'PUT' | 'DELETE', url: string, data?: unknown, withCsrf = true) {
  const cookies = await page.context().cookies();
  const xsrf = cookies.find((c) => c.name === 'XSRF-TOKEN')?.value ?? '';
  return page.request.fetch(url, {
    method,
    data,
    headers: withCsrf ? { 'X-XSRF-TOKEN': xsrf, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
  });
}

async function calendarCell(date: string) {
  const [y, m] = date.split('-').map(Number);
  await page.goto(`/calendar?year=${y}&month=${m}`);
  const cell = page.locator(`td[data-day="${date}"]`);
  await cell.waitFor();
  return cell;
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page.close();
});

// =================== Authentication ===================
test.describe('Authentication', () => {
  test('anonymous user is redirected to login (with return URL)', async () => {
    await page.goto('/bookings');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fbookings/);
  });

  test('required-field validation on login', async () => {
    await page.click('.login-card button[type=submit]');
    await expect(page.getByText('Please enter your username or email.')).toBeVisible();
    await expect(page.getByText('Please enter your password.')).toBeVisible();
  });

  test('wrong password is rejected with the generic message', async () => {
    await login(page, 'admin', 'wrong');
    await expect(page.getByText('Invalid username/email or password.')).toBeVisible();
  });

  test('login works and returns to the requested page', async () => {
    await login(page);
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(page.locator('.page-title')).toHaveText('Bookings');
  });

  test('session survives a page refresh', async () => {
    await page.reload();
    await expect(page.locator('.page-title')).toHaveText('Bookings');
    await expect(page).toHaveURL(/\/bookings$/);
  });

  test('login also accepts the email address', async ({ browser }) => {
    const p = await browser.newPage();
    await p.goto('/login');
    await login(p, 'admin@partyplot.local');
    await expect(p.locator('.page-title')).toHaveText('Dashboard');
    await p.close();
  });

  test('API rejects anonymous calls with 401 and POSTs without CSRF token with 400', async ({ browser }) => {
    const anon = await browser.newPage();
    expect((await anon.request.get('/api/customers')).status()).toBe(401);
    await anon.close();
    const noCsrf = await api('POST', '/api/customers', { customerName: 'X', mobileNumber: '9000000000' }, false);
    expect(noCsrf.status()).toBe(400);
  });
});

// =================== Customers ===================
test.describe('Customers', () => {
  test('create three customers', async () => {
    await createCustomer('Ramesh Patel', '9876543210', 'Ahmedabad');
    await expect(page.locator('.alert-success')).toContainText('Customer "Ramesh Patel" added successfully.');
    await createCustomer('Sita Sharma', '9123456780', 'Surat');
    await createCustomer('Amit Shah', '9988776655', 'Vadodara');
    await page.goto('/customers');
    await expect(page.locator('tbody tr')).toHaveCount(3);
  });

  test('client validation: required, mobile format', async () => {
    await page.goto('/customers/new');
    await page.fill('#MobileNumber', '98765 43210');
    await page.click('main button[type=submit]');
    await expect(page.getByText('Please enter the customer name.')).toBeVisible();
    await expect(page.getByText('Enter a valid mobile number (10 to 14 digits, optional +).')).toBeVisible();
  });

  test('duplicate mobile number is rejected by the server', async () => {
    await page.goto('/customers/new');
    await page.fill('#CustomerName', 'Dup');
    await page.fill('#MobileNumber', '9876543210');
    await page.click('main button[type=submit]');
    await expect(page.getByText('This mobile number is already registered to "Ramesh Patel".')).toBeVisible();
  });

  test('search by mobile number', async () => {
    await page.goto('/customers?search=9123');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody')).toContainText('Sita Sharma');
  });

  test('search box submits and Clear resets', async () => {
    await page.goto('/customers');
    await page.fill('input[name=search]', 'amit');
    await page.click('button:has-text("Search")');
    await expect(page).toHaveURL(/search=amit/);
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await page.click('a:has-text("Clear")');
    await expect(page.locator('tbody tr')).toHaveCount(3);
  });

  test('edit customer details', async () => {
    await page.goto('/customers?search=Amit');
    await page.click('tbody a[title=Edit]');
    await page.fill('#City', 'Vadodara City');
    await page.click('main button[type=submit]');
    await expect(page.locator('.alert-success')).toContainText('Customer details updated successfully.');
    await expect(page.locator('main')).toContainText('Vadodara City');
  });

  test('delete a customer without bookings (with confirmation)', async () => {
    await createCustomer('Temp Person', '9000000099', 'X');
    await page.goto('/customers?search=Temp');
    await page.click('tbody button[title=Delete]');
    await expect(page.locator('.modal')).toContainText('Delete customer "Temp Person"? This cannot be undone.');
    await page.click('.modal .confirm-ok');
    await expect(page.locator('.alert-success')).toContainText('Customer "Temp Person" deleted.');
    await expect(page).toHaveURL(/\/customers$/);
  });

  test('pagination: 10 per page and keeps the search', async () => {
    for (let i = 0; i < 9; i++) {
      const r = await api('POST', '/api/customers', { customerName: `Page Test ${i}`, mobileNumber: `90000001${pad(i)}` });
      expect(r.status()).toBe(200);
    }
    await page.goto('/customers');
    await expect(page.locator('tbody tr')).toHaveCount(10);
    await expect(page.getByText('Showing 1 to 10 of 12 records')).toBeVisible();
    await page.click('.pagination a:has-text("2")');
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await page.goto('/customers?search=Page%20Test&page=1');
    await expect(page.getByText('of 9 records')).toBeVisible();
    for (let i = 0; i < 9; i++) {
      const list = await (await page.request.get(`/api/customers?search=Page%20Test%20${i}`)).json();
      await api('DELETE', `/api/customers/${list.items[0].id}`);
    }
  });
});

// =================== Bookings ===================
test.describe('Bookings', () => {
  test('create booking: number generated, remaining = total - advance', async () => {
    await createBooking({ customer: 'Ramesh', event: 'Wedding Reception', date: plus(3), start: '10:00', end: '14:00', total: 150000, advance: 50000 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await expect(page.locator('.alert-success')).toContainText(/Booking PPB-\d{4}-0001 created/);
    await expect(page.locator('main')).toContainText('₹ 1,00,000.00');
  });

  test('live remaining amount and advance warning in the form', async () => {
    await page.goto('/bookings/new');
    await page.fill('#TotalAmount', '1000');
    await page.fill('#AdvanceAmount', '250');
    await expect(page.locator('#remainingAmount')).toHaveValue('750.00');
    await page.fill('#AdvanceAmount', '2000');
    await expect(page.locator('#advanceError')).toBeVisible();
  });

  test('overlapping booking is blocked with a clear message', async () => {
    await createBooking({ customer: 'Sita', event: 'Birthday Party', date: plus(3), start: '13:00', end: '16:00', total: 20000, advance: 5000 });
    await expect(page).toHaveURL(/\/bookings\/new$/);
    expect(await formText()).toContain('Not available: the party plot is already booked');
  });

  test('back-to-back booking on the same day is allowed', async () => {
    await createBooking({ customer: 'Sita', event: 'Birthday Party', date: plus(3), start: '14:00', end: '18:00', total: 20000, advance: 5000 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
  });

  test('advance greater than total is rejected (client and server)', async () => {
    await createBooking({ customer: 'Amit', event: 'Engagement', date: plus(5), start: '18:00', end: '22:00', total: 10000, advance: 20000 });
    expect(await formText()).toContain('Advance payment cannot be greater than the total amount.');
    const r = await api('POST', '/api/bookings', {
      customerId: 1, eventName: 'X', startDate: plus(5), startTime: '18:00:00', endDate: plus(5), endTime: '22:00:00',
      totalAmount: 10000, advanceAmount: 20000, status: 'Confirmed', groundType: 'FullGround',
      paymentReceivedBy: 'Manager', paymentDate: today, paymentMode: 'Cash',
    });
    expect(r.status()).toBe(400);
    expect(JSON.stringify(await r.json())).toContain('Advance payment cannot be greater than the total amount.');
  });

  test('end time before start time is rejected', async () => {
    await createBooking({ customer: 'Amit', event: 'Engagement', date: plus(5), start: '22:00', end: '18:00', total: 10000, advance: 0 });
    expect(await formText()).toContain('End time must be later than start time');
  });

  test('pending booking is created and also blocks the slot', async () => {
    await createBooking({ customer: 'Amit', event: 'Engagement', date: plus(5), start: '18:00', end: '22:00', total: 40000, advance: 0, status: 'Pending' });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await createBooking({ customer: 'Ramesh', event: 'Puja', date: plus(5), start: '19:00', end: '20:00', total: 5000, advance: 0 });
    expect(await formText()).toContain('Not available');
  });

  test('cancel a booking with a reason; the slot becomes free', async () => {
    await createBooking({ customer: 'Amit', event: 'Kitty Party', date: plus(7), start: '11:00', end: '13:00', total: 8000, advance: 8000 });
    await page.click('button:has-text("Cancel Booking")');
    await page.fill('#reason', 'Customer postponed');
    await page.click('.modal button:has-text("Yes, cancel booking")');
    await expect(page.locator('.alert-success')).toContainText('has been cancelled');
    await expect(page.locator('main')).toContainText('Reason: Customer postponed');
    await createBooking({ customer: 'Sita', event: 'Mehendi', date: plus(7), start: '11:00', end: '13:00', total: 12000, advance: 2000 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
  });

  test('cancelled booking cannot be edited', async () => {
    const list = await (await page.request.get('/api/bookings?status=Cancelled')).json();
    const id = list.items[0].id;
    await page.goto(`/bookings/${id}/edit`);
    await expect(page).toHaveURL(new RegExp(`/bookings/${id}$`));
    await expect(page.locator('.alert-danger')).toContainText('Cancelled bookings cannot be edited.');
    await expect(page.locator('a:has-text("Edit")')).toHaveCount(0);
  });

  test('availability API reports the conflict', async () => {
    const r = await (await page.request.get(`/api/bookings/availability?startDate=${plus(3)}&startTime=12:00&endDate=${plus(3)}&endTime=15:00`)).json();
    expect(r.available).toBe(false);
    expect(r.bookings).toHaveLength(2);
  });

  test('live availability panel in the form', async () => {
    await page.goto(`/bookings/new?date=${plus(3)}`);
    await page.fill('#StartTime', '12:00');
    await page.fill('#EndTime', '15:00');
    await expect(page.locator('#availabilityStatus')).toContainText('Not available: this period overlaps 2 existing booking(s).');
    await expect(page.locator('#availabilityList .overlap')).toHaveCount(2);
    await page.fill('#StartTime', '19:00');
    await page.fill('#EndTime', '21:00');
    await expect(page.locator('#availabilityStatus')).toContainText('is free');
  });

  // ---------- multi-day events ----------
  let multiUrl = '';
  test('multi-day booking (3 days) is created', async () => {
    await createBooking({ customer: 'Ramesh', event: 'Wedding (3 days)', date: plus(20), endDate: plus(22), start: '10:00', end: '14:00', total: 300000, advance: 100000 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await expect(page.locator('main')).toContainText('3 days');
    multiUrl = page.url();
  });

  test('middle day of a multi-day event is blocked', async () => {
    await createBooking({ customer: 'Sita', event: 'Party', date: plus(21), start: '15:00', end: '18:00', total: 9000, advance: 0 });
    expect(await formText()).toContain('Not available');
  });

  test('slots before the start and after the end of a multi-day event are allowed', async () => {
    await createBooking({ customer: 'Sita', event: 'Breakfast Meet', date: plus(20), start: '07:00', end: '10:00', total: 3000, advance: 0 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await createBooking({ customer: 'Amit', event: 'Evening Party', date: plus(22), start: '14:00', end: '20:00', total: 9000, advance: 0 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
  });

  test('a multi-day request overlapping an existing booking is blocked', async () => {
    await createBooking({ customer: 'Amit', event: 'Expo', date: plus(2), endDate: plus(4), start: '09:00', end: '09:00', total: 50000, advance: 0 });
    expect(await formText()).toContain('Not available');
  });

  test('overnight event is allowed and blocks the early hours of the next day', async () => {
    await createBooking({ customer: 'Sita', event: 'Sangeet Night', date: plus(25), endDate: plus(26), start: '20:00', end: '02:00', total: 40000, advance: 10000 });
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await createBooking({ customer: 'Amit', event: 'Late Party', date: plus(26), start: '01:00', end: '03:00', total: 5000, advance: 0 });
    expect(await formText()).toContain('Not available');
  });

  test('end date before start date is rejected', async () => {
    await createBooking({ customer: 'Amit', event: 'Bad Dates', date: plus(30), endDate: plus(29), start: '10:00', end: '12:00', total: 5000, advance: 0 });
    expect(await formText()).toContain('end date cannot be before the start date');
  });

  test('end date follows the start date and shows the duration', async () => {
    await page.goto('/bookings/new');
    await page.fill('#StartDate', plus(40));
    await expect(page.locator('#EndDate')).toHaveValue(plus(40));
    await expect(page.locator('#durationText')).toContainText('One-day event.');
    await page.fill('#EndDate', plus(42));
    await expect(page.locator('#durationText')).toContainText('Multi-day event: 3 days');
    await page.fill('#StartDate', plus(41));
    await expect(page.locator('#EndDate')).toHaveValue(plus(43));
  });

  test('availability API detects a multi-day overlap', async () => {
    const r = await (await page.request.get(`/api/bookings/availability?startDate=${plus(19)}&startTime=09:00&endDate=${plus(23)}&endTime=09:00`)).json();
    expect(r.available).toBe(false);
    expect(r.bookings.some((b: { overlaps: boolean }) => b.overlaps)).toBe(true);
  });

  test('calendar marks every day of the multi-day event', async () => {
    let c = await calendarCell(plus(20));
    await expect(c).toHaveClass(/day-booked/);
    await expect(c).toContainText('From 10 AM');
    c = await calendarCell(plus(21));
    await expect(c).toHaveClass(/day-booked/);
    await expect(c).toContainText('All day');
    c = await calendarCell(plus(22));
    await expect(c).toHaveClass(/day-booked/);
    await expect(c).toContainText('Until 2 PM');
    await c.click();
    await expect(page.locator('#dayModalBody')).toContainText('Wedding (3 days)');
    await page.keyboard.press('Escape');
  });

  test('booking list date filter includes ongoing multi-day events', async () => {
    await page.goto(`/bookings?date=${plus(21)}`);
    await expect(page.locator('tbody')).toContainText('Wedding (3 days)');
  });

  test('edit form loads start and end date', async () => {
    await page.goto(multiUrl + '/edit');
    await expect(page.locator('#StartDate')).toHaveValue(plus(20));
    await expect(page.locator('#EndDate')).toHaveValue(plus(22));
    await expect(page.locator('#StartTime')).toHaveValue('10:00');
  });

  test('edit booking saves', async () => {
    await page.goto(`/bookings?search=Sita&date=${plus(3)}`);
    await page.click('tbody a[title=Edit]');
    // The amount already received is read-only on edit (payments are recorded separately).
    await expect(page.locator('#ReceivedAmount')).toHaveValue('5000.00');
    await page.fill('#TotalAmount', '25000');
    await page.click('#bookingForm button[type=submit]');
    await expect(page.locator('.alert-success')).toContainText('updated successfully');
  });

  test('edit into an overlapping slot is blocked', async () => {
    await page.click('a:has-text("Edit")');
    await page.fill('#StartTime', '12:00');
    await page.click('#bookingForm button[type=submit]');
    await expect(page.locator('#bookingForm .alert-danger')).toContainText('Not available');
  });

  test('mark a booking as completed', async () => {
    await page.goto('/bookings?search=Mehendi');
    await page.click('tbody a[title=View]');
    await page.click('button:has-text("Mark Completed")');
    await page.click('.modal .confirm-ok');
    await expect(page.locator('.alert-success')).toContainText('marked as completed');
    await expect(page.locator('.card-header .badge')).toHaveText('Completed');
  });

  test('cancel from the list asks for confirmation and opens the booking', async () => {
    await page.goto('/bookings?search=Evening');
    await page.click('tbody button[title="Cancel booking"]');
    await expect(page.locator('.modal')).toContainText('Cancel booking');
    await page.click('.modal button:has-text("No, go back")');
    await expect(page.locator('tbody .badge').first()).toHaveText('Confirmed');
  });

  test('customers with bookings cannot be deleted (UI and API)', async () => {
    await page.goto('/customers');
    await expect(page.locator('button[disabled][title*="cannot be deleted"]')).toHaveCount(3);
    const r = await api('DELETE', '/api/customers/1');
    expect(r.status()).toBe(409);
  });

  test('booking search by mobile number', async () => {
    await page.goto('/bookings?search=9988776655');
    await expect(page.locator('tbody tr')).toHaveCount(3);
  });

  test('status filter', async () => {
    await page.goto('/bookings');
    await page.selectOption('#bookingStatus', 'Pending');
    await page.click('button:has-text("Filter")');
    await expect(page).toHaveURL(/status=Pending/);
    await expect(page.locator('tbody tr')).toHaveCount(1);
  });
});

// =================== Calendar ===================
test.describe('Booking calendar', () => {
  test('booked date is red with a multiple-booking badge', async () => {
    const cell = await calendarCell(plus(3));
    await expect(cell).toHaveClass(/day-booked/);
    await expect(cell.locator('.badge')).toHaveText('2');
  });

  test('pending date is yellow, free date is green', async () => {
    await expect(await calendarCell(plus(5))).toHaveClass(/day-pending/);
    await expect(await calendarCell(plus(10))).toHaveClass(/day-available/);
  });

  test('clicking a date shows its bookings with name, mobile, event', async () => {
    const cell = await calendarCell(plus(3));
    await cell.click();
    const modal = page.locator('#dayModalBody');
    await expect(modal).toContainText('Ramesh Patel');
    await expect(modal).toContainText('9876543210');
    await expect(modal).toContainText('Wedding Reception');
    await expect(modal.getByText('Add booking for another time slot')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('keyboard: Enter on a date opens it; "Book this date" pre-fills the form', async () => {
    const cell = await calendarCell(plus(10));
    await cell.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#dayModalBody')).toContainText('This date is available');
    await page.click('#dayModalBody a:has-text("Book this date")');
    await expect(page).toHaveURL(new RegExp(`/bookings/new\\?date=${plus(10)}`));
    await expect(page.locator('#StartDate')).toHaveValue(plus(10));
  });

  test('month navigation and month picker', async () => {
    await page.goto('/calendar');
    const title = await page.locator('h2').innerText();
    await page.click('a[title="Next month"]');
    await expect(page.locator('h2')).not.toHaveText(title);
    await page.click('a:has-text("Today")');
    await expect(page.locator('h2')).toHaveText(title);
    await page.fill('#monthPicker', '2027-03');
    await expect(page).toHaveURL(/year=2027&month=3/);
    await expect(page.locator('h2')).toHaveText('March 2027');
  });

  test('year view renders 12 months and opens day details', async () => {
    await page.goto('/calendar/year');
    await expect(page.locator('.mini-cal')).toHaveCount(12);
    await page.locator(`.mini-day[data-day="${today}"]`).click();
    await expect(page.locator('#dayModalBody .modal-title')).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

// =================== Dashboard ===================
test.describe('Dashboard', () => {
  test('statistics cards', async () => {
    await page.goto('/');
    const cards = page.locator('.stat-card');
    await expect(cards.nth(0)).toContainText('3');
    await expect(cards.nth(1)).toContainText('8');
    await expect(cards.nth(5)).toContainText('1');
    await expect(cards.nth(4)).toContainText('1'); // completed (Mehendi)
  });

  test('charts render and the monthly summary has 12 rows + total', async () => {
    await page.goto('/');
    await expect(page.locator('#monthlyChart')).toBeVisible();
    await expect(page.locator('#statusChart')).toBeVisible();
    await expect(page.locator('table.table-striped tbody tr')).toHaveCount(12);
  });

  test('year arrows change the chart year', async () => {
    await page.click('a[aria-label="Next year"]');
    await expect(page).toHaveURL(/year=\d{4}/);
    await expect(page.locator('.card-header').first()).toContainText(String(new Date().getFullYear() + 1));
  });
});

// =================== Reports ===================
test.describe('Reports', () => {
  for (const type of ['daily', 'monthly', 'datewise', 'customer', 'status', 'payment']) {
    test(`${type} report renders`, async () => {
      await page.goto(`/reports?type=${type}&fromDate=${today}&toDate=${plus(30)}`);
      await expect(page.locator('.report-area h2')).toBeVisible();
    });
  }

  test('date-wise report totals exclude cancelled bookings', async () => {
    await page.goto(`/reports?type=datewise&fromDate=${today}&toDate=${plus(30)}`);
    await expect(page.locator('.report-area')).toContainText('excluding cancelled');
  });

  test('old-style report links (Type=, FromDate=) still work', async () => {
    await page.goto(`/Reports?Type=customer&FromDate=${today}&ToDate=${plus(30)}`);
    await expect(page.locator('.report-area h2')).toHaveText('Customer-wise Booking Report');
  });

  test('filters: customer and status', async () => {
    await page.goto(`/reports?type=datewise&fromDate=${today}&toDate=${plus(30)}`);
    await page.fill('#Customer', 'Amit');
    await page.selectOption('#Status', 'Pending');
    await page.click('button:has-text("Show")');
    await expect(page).toHaveURL(/customer=Amit/);
    await expect(page.locator('.report-table tbody tr')).toHaveCount(1);
  });

  test('Excel export downloads an .xlsx file', async () => {
    await page.goto(`/reports?type=datewise&fromDate=${today}&toDate=${plus(30)}`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Excel")')]);
    expect(download.suggestedFilename()).toMatch(/^datewise-report-.*\.xlsx$/);
    const path = await download.path();
    const fs = await import('node:fs');
    expect(fs.statSync(path!).size).toBeGreaterThan(4000);
  });

  test('print hides navigation', async () => {
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('#reportForm')).toBeHidden();
    await expect(page.locator('.report-area')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  });
});


// =================== Payments, expenses, ledger, financial reports ===================
test.describe('Finance', () => {
  test('ground type is required; payment receiver is required when an advance is entered', async () => {
    await page.goto('/bookings/new');
    await page.fill('#TotalAmount', '5000');
    await page.fill('#AdvanceAmount', '1000');
    await page.click('#bookingForm button[type=submit]');
    expect(await formText()).toContain('Please select the ground type.');
    expect(await formText()).toContain('Please enter who received the payment.');
  });

  test('booking details show ground, payment status and the advance as a payment', async () => {
    await page.goto('/bookings?search=Wedding%20Reception');
    await page.click('tbody a[title=View]');
    await expect(page.locator('#groundType')).toContainText('Full Ground');
    await expect(page.locator('#paymentStatus')).toHaveText('Partially Paid');
    await expect(page.locator('#paymentHistory')).toContainText('Manager');
    await expect(page.locator('#paymentHistory')).toContainText('₹ 50,000.00');
  });

  test('pending payments list; receive a partial payment', async () => {
    await page.goto('/payments/pending?search=Wedding%20Reception');
    const row = page.locator('#pendingTable tbody tr').first();
    await expect(row).toContainText('₹ 1,00,000.00');
    await row.locator('button:has-text("Receive Payment")').click();
    await expect(page.locator('#payAmount')).toHaveValue('100000.00');
    await page.fill('#payAmount', '999999');
    await page.click('#paymentForm button[type=submit]');
    await expect(page.locator('#paymentForm')).toContainText('cannot be more than the pending amount');
    await page.fill('#payAmount', '40000');
    await page.selectOption('#payMode', 'Online');
    await page.fill('#payRef', 'UPI-123');
    await page.fill('#payReceivedBy', 'Suresh');
    await page.click('#paymentForm button[type=submit]');
    // The dialog offers the receipt (PDF with the logo) before closing
    await expect(page.locator('#paymentSaved')).toContainText('₹ 40,000.00');
    const href = await page.locator('#paymentReceipt').getAttribute('href');
    const pdf = await page.request.get(href!);
    expect(pdf.headers()['content-type']).toBe('application/pdf');
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
    await page.click('#paymentDone');
    await expect(page.locator('.alert-success')).toBeVisible();
    await expect(page.locator('#pendingTable tbody tr').first()).toContainText('₹ 60,000.00');
  });

  test('payment history and booking ledger with running balance', async () => {
    await page.goto('/bookings?search=Wedding%20Reception');
    await page.click('tbody a[title=View]');
    await expect(page.locator('#paymentHistory tbody tr')).toHaveCount(2);
    await expect(page.locator('#paymentHistory')).toContainText('Suresh');
    await page.click('#bookingLedgerLink');
    await expect(page).toHaveURL(/\/ledger\?bookingId=\d+$/);
    await expect(page.locator('#ledgerTable tbody tr')).toHaveCount(2);
    await expect(page.locator('#ledgerTable tbody tr').nth(1)).toContainText('₹ 90,000.00');
    await expect(page.locator('#ledgerTotals')).toContainText('₹ 90,000.00');
  });

  test('add an expense and other income; totals and net', async () => {
    await page.goto('/expenses');
    await page.click('button:has-text("New Entry")');
    await page.selectOption('#CategoryId', { label: 'Electricity Bill' });
    await page.fill('#Description', 'Electricity bill for the month');
    await page.fill('#Amount', '2500');
    await page.click('#expenseForm button[type=submit]');
    await expect(page.locator('#expensesTable tbody tr')).toHaveCount(1);

    await page.click('button:has-text("New Entry")');
    await page.selectOption('#CategoryId', { label: 'Other Income' });
    await expect(page.locator('#typeCredit')).toBeChecked();
    await page.fill('#Description', 'Canteen rent');
    await page.fill('#Amount', '1000');
    await page.click('#expenseForm button[type=submit]');
    await expect(page.locator('#expensesTable tbody tr')).toHaveCount(2);
    await expect(page.locator('main')).toContainText('-₹ 1,500.00');
  });

  test('expense validation', async () => {
    await page.goto('/expenses');
    await page.click('button:has-text("New Entry")');
    await page.click('#expenseForm button[type=submit]');
    await expect(page.locator('#expenseForm')).toContainText('Please select the expense type.');
    await expect(page.locator('#expenseForm')).toContainText('Please enter the amount.');
    await page.click('.modal button:has-text("Close")');
  });

  test('delete an expense with a reason, then restore it', async () => {
    await page.goto('/expenses?search=Canteen');
    await page.click('#expensesTable button[title=Delete]');
    await page.fill('#reasonText', 'Entered twice');
    await page.click('.modal button:has-text("Delete")');
    await expect(page.locator('#expensesTable tbody')).toContainText('No entries match');
    await page.goto('/expenses?search=Canteen&includeDeleted=true');
    await expect(page.locator('#expensesTable tbody tr')).toContainText('Deleted');
    await page.click('#expensesTable button[title=Restore]');
    await expect(page.locator('#expensesTable tbody tr .badge')).toHaveCount(0);
  });

  test('categories: add one, duplicates are refused', async () => {
    await page.goto('/expenses?tab=categories');
    await page.fill('#catName', 'Umpire Fees');
    await page.click('button:has-text("Add category")');
    await expect(page.locator('#categoriesTable')).toContainText('Umpire Fees');
    await page.fill('#catName', 'umpire fees');
    await page.click('button:has-text("Add category")');
    await expect(page.locator('main .alert-danger')).toBeVisible();
  });

  test('ledger: totals and Excel export', async () => {
    await page.goto('/ledger');
    await expect(page.locator('#ledgerTotals')).toContainText('Closing balance');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#ledgerExcel')]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test('financial reports: P&L and receiver-wise collections, PDF export', async () => {
    await page.goto('/finance-reports?type=pnl');
    await expect(page.locator('#reportSummary')).toContainText('Net cash flow');
    await page.goto('/finance-reports?type=collections&receivedBy=Suresh');
    await expect(page.locator('#financeReport')).toContainText('Suresh');
    await expect(page.locator('#reportSummary')).toContainText('₹ 40,000.00');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#reportPdf')]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });

  test('dashboard finance cards and charts', async () => {
    await page.goto('/');
    await expect(page.locator('#finExpenses')).toContainText('₹ 2,500.00');
    await expect(page.locator('#finOther')).toContainText('₹ 1,000.00');
    await expect(page.locator('#incomeExpenseChart')).toBeVisible();
    await expect(page.locator('#collectionTrendChart')).toBeVisible();
    await expect(page.locator('#paymentStatusChart')).toBeVisible();
  });

  test('booking list ground filter', async () => {
    await page.goto('/bookings');
    await page.selectOption('#bookingGround', 'SmallGround');
    await page.click('button:has-text("Filter")');
    await expect(page).toHaveURL(/groundType=SmallGround/);
    await expect(page.locator('tbody')).toContainText('No bookings');
  });
});


// =================== Branding (logo) ===================
test.describe('Branding', () => {
  test('logo in the sidebar and the browser tab title uses the company name', async () => {
    await page.goto('/');
    const logo = page.locator('.sidebar-brand img.brand-logo');
    await expect(logo).toBeVisible();
    expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    // Not stretched: shown with the image's own proportions
    const ratio = await logo.evaluate((img: HTMLImageElement) => [img.clientWidth / img.clientHeight, img.naturalWidth / img.naturalHeight]);
    expect(Math.abs(ratio[0] - ratio[1])).toBeLessThan(0.03);
    await expect(page).toHaveTitle(/VD Cricket Ground/);
  });

  test('printed pages start with the logo letterhead', async () => {
    await page.goto(`/reports?type=datewise&fromDate=${today}&toDate=${plus(30)}`);
    await expect(page.locator('.print-brand')).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.print-brand')).toBeVisible();
    await expect(page.locator('.print-brand')).toContainText('VD Cricket Ground & Party Plot');
    await page.emulateMedia({ media: 'screen' });
  });

  test('booking receipt and payment receipts are PDFs', async () => {
    await page.goto('/bookings?search=Wedding%20Reception');
    await page.click('tbody a[title=View]');
    for (const link of [page.locator('#bookingReceipt'), page.locator('#paymentHistory a[title="Receipt (PDF)"]').first()]) {
      const r = await page.request.get((await link.getAttribute('href'))!);
      expect(r.status()).toBe(200);
      expect(r.headers()['content-disposition']).toMatch(/^inline; filename=.*\.pdf/);
      expect((await r.body()).length).toBeGreaterThan(20000); // includes the logo image
    }
  });

  test('Excel exports include the logo image', async () => {
    const r = await page.request.get(`/api/reports/export?type=datewise&fromDate=${today}&toDate=${plus(30)}`);
    expect((await r.body()).includes(Buffer.from('xl/media/image1.png'))).toBe(true);
  });
});

// =================== Navigation, routing, errors ===================
test.describe('Navigation and routing', () => {
  test('sidebar highlights the current module', async () => {
    await page.goto('/bookings/new');
    await expect(page.locator('.sidebar-link.active')).toHaveText(/Bookings/);
  });

  test('old MVC URLs redirect to the new pages', async () => {
    await page.goto('/Bookings/Details/1');
    await expect(page).toHaveURL(/\/bookings\/1$/);
    await page.goto('/Customers/Create?returnTo=booking');
    await expect(page).toHaveURL(/\/customers\/new\?returnTo=booking$/);
    await page.goto('/Home/Index');
    await expect(page).toHaveURL(/\/$/);
  });

  test('"New Customer" from the booking form returns to the booking form', async () => {
    await page.goto('/bookings/new');
    await page.click('a:has-text("New Customer")');
    await page.fill('#CustomerName', 'Walk In');
    await page.fill('#MobileNumber', '9111111111');
    await page.click('main button[type=submit]');
    await expect(page).toHaveURL(/\/bookings\/new\?customerId=\d+$/);
    await expect(page.locator('#CustomerId option:checked')).toHaveText('Walk In (9111111111)');
  });

  test('unknown page and unknown record show "not found"', async () => {
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { level: 2, name: 'Page not found' })).toBeVisible();
    await page.goto('/bookings/99999');
    await expect(page.getByRole('heading', { level: 2, name: 'Page not found' })).toBeVisible();
  });

  test('browser back button works between pages', async () => {
    await page.goto('/customers');
    await page.goto('/bookings');
    await page.goBack();
    await expect(page.locator('.page-title')).toHaveText('Customers');
  });

  test('mobile layout: menu opens and closes after navigating', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/calendar');
    await expect(page.locator('#sidebar')).not.toHaveClass(/show/);
    await page.click('#sidebarToggle');
    await expect(page.locator('#sidebar')).toHaveClass(/show/);
    await page.click('#sidebar a:text-is("Reports")');
    await expect(page).toHaveURL(/\/reports/);
    await expect(page.locator('#sidebar')).not.toHaveClass(/show/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  test('expired session mid-use returns to login and back to the page', async () => {
    await page.goto('/customers');
    await expect(page.locator('tbody tr').first()).toBeVisible();
    // The server session ends while the app is open (cookie gone), then the admin clicks a menu item.
    await page.context().clearCookies({ name: 'PartyPlot.Auth' });
    await page.click('.sidebar a:has-text("Bookings")');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fbookings$/);
    await login(page);
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(page.locator('tbody tr').first()).toBeVisible();
  });

  test('no JavaScript errors on any page', async ({ browser }) => {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('/login');
    await login(p);
    await p.waitForURL((u) => !u.pathname.startsWith('/login'));
    for (const url of ['/', '/customers', '/customers/1', '/customers/1/edit', '/bookings', '/bookings/1', '/bookings/1/edit', '/bookings/new', '/calendar', '/calendar/year', '/reports',
      '/payments/pending', '/expenses', '/expenses?tab=categories', '/ledger', '/ledger?customerId=1', '/finance-reports?type=pnl']) {
      await p.goto(url);
      await p.waitForLoadState('networkidle');
    }
    expect(errors).toEqual([]);
    await p.close();
  });

  test('logout asks for confirmation and ends the session', async () => {
    await page.goto('/');
    await page.click('.sidebar button:has-text("Logout")');
    await page.click('.modal .confirm-ok');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText('You have been logged out.')).toBeVisible();
    await expect(page.locator('.login-card img.brand-logo')).toBeVisible();
    await page.goto('/customers');
    await expect(page).toHaveURL(/\/login\?returnUrl=/);
  });
});
