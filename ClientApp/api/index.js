// @ts-check
/**
 * Party Plot Booking API as one Vercel Function (Node.js + MongoDB driver).
 * vercel.json sends every /api/<path> request here as /api?path=<path>.
 * Same endpoints, JSON and rules as the former ASP.NET Core API, so the React app is unchanged.
 */
import { checkXsrf, clearSession, issueXsrf, readSession, requireSession, userDto, verifyPassword, hashPassword, writeSession } from './_lib/auth.js';
import * as bookings from './_lib/bookings.js';
import * as customers from './_lib/customers.js';
import { appSecret, collections } from './_lib/db.js';
import { now, parseDate, parseTime } from './_lib/dates.js';
import { apiNotFound, HttpError, notLoggedIn, Request, Response, validationProblem } from './_lib/http.js';
import { EXCEL_TYPE, exportExcel, report } from './_lib/reports.js';
import { calendarDay, calendarMonth, calendarYear, dashboard } from './_lib/views.js';
import * as payments from './_lib/payments.js';
import * as expenses from './_lib/expenses.js';
import { categoryOptions, ledger } from './_lib/ledger.js';
import * as finance from './_lib/finance-reports.js';
import { fileName, toExcel, toPdf } from './_lib/finance-export.js';
import { bookingReceipt, paymentReceipt } from './_lib/receipts.js';
import { history } from './_lib/audit.js';
import { GROUND_TYPES, PAYMENT_MODES, PAYMENT_STATUS, pickKey } from './_lib/model.js';

/** @type {Promise<Buffer> | undefined} */
let sessionKey;
const key = () => (sessionKey ??= appSecret('session').catch((e) => { sessionKey = undefined; throw e; }));

/** Whole number as ASP.NET binds it, or undefined when missing/invalid. */
const int = (/** @type {string | undefined} */ v) => (v !== undefined && /^-?\d+$/.test(v.trim()) ? Number(v) : undefined);
/** A DateTime parameter that ASP.NET would bind to default(DateTime) when missing. */
const requiredDate = (/** @type {string | undefined} */ v) => parseDate(v ?? '') ?? parseDate('0001-01-01');

/**
 * @param {import('node:http').IncomingMessage} rawReq
 * @param {import('node:http').ServerResponse} rawRes
 */
export default async function handler(rawReq, rawRes) {
  const req = new Request(rawReq);
  const res = new Response(rawRes);
  try {
    const result = await route(req, res);
    if (result === undefined) res.send(204);
    else if (result && typeof result === 'object' && 'file' in result) res.file(result.file, result.contentType ?? EXCEL_TYPE, result.fileName, result.inline === true);
    else res.send(200, result);
  } catch (error) {
    if (error instanceof HttpError) {
      res.send(error.status, error.body);
      return;
    }
    console.error(error);
    res.send(500, {
      type: 'https://tools.ietf.org/html/rfc9110#section-15.6.1',
      title: 'An error occurred while processing your request.', status: 500,
    });
  }
}

/** @param {Request} req @param {Response} res @returns {Promise<any>} */
async function route(req, res) {
  const k = await key();
  const user = readSession(req, res, k);
  const { method, path } = req;
  const parts = path.split('/').filter(Boolean);
  const id = parts[1] !== undefined && /^\d+$/.test(parts[1]) ? Number(parts[1]) : null;
  const is = (/** @type {string} */ m, /** @type {RegExp} */ p) => method === m && p.test(path);
  const changes = method === 'POST' || method === 'PUT' || method === 'DELETE';

  // ---------------- Login (open to everyone; POSTs still need the CSRF token) ----------------
  if (parts[0] === 'auth') {
    if (is('GET', /^\/auth\/me$/)) {
      issueXsrf(res, req, k, user);   // the React app calls this once on start-up, before any POST
      if (!user) throw notLoggedIn();
      return userDto(user);
    }
    if (is('POST', /^\/auth\/login$/)) {
      checkXsrf(req, k, user);
      return login(req, res, k);
    }
    if (is('POST', /^\/auth\/logout$/)) {
      checkXsrf(req, k, user);
      clearSession(res, req);
      issueXsrf(res, req, k, null);
      return undefined;
    }
    throw apiNotFound();
  }

  // ---------------- Everything else: logged-in admin only ----------------
  const known = ['customers', 'bookings', 'dashboard', 'calendar', 'reports', 'payments', 'expenses', 'expense-categories', 'ledger', 'finance-reports', 'finance-options'];
  if (!known.includes(parts[0])) throw apiNotFound();
  requireSession(user);
  if (changes) checkXsrf(req, k, user);

  // Customers
  if (is('GET', /^\/customers$/)) return customers.search(req.q('search'), int(req.q('page')) ?? 1);
  if (is('GET', /^\/customers\/lookup$/)) return customers.lookup();
  if (is('GET', /^\/customers\/\d+$/)) return customers.details(/** @type {number} */ (id));
  if (is('POST', /^\/customers$/)) return customers.create(await req.json());
  if (is('PUT', /^\/customers\/\d+$/)) return customers.update(/** @type {number} */ (id), await req.json());
  if (is('DELETE', /^\/customers\/\d+$/)) return customers.remove(/** @type {number} */ (id));

  // Bookings
  const who = /** @type {import('./_lib/auth.js').SessionUser} */ (user).username;
  const ground = () => pickKey(GROUND_TYPES, req.q('groundType'));
  const payStatus = () => pickKey(PAYMENT_STATUS, req.q('paymentStatus'));
  if (is('GET', /^\/bookings$/)) return bookings.search({
    search: req.q('search'), date: parseDate(req.q('date') ?? ''), status: bookings.parseStatus(req.q('status')), page: int(req.q('page')) ?? 1,
    groundType: ground(), paymentStatus: payStatus(),
  });
  if (is('GET', /^\/bookings\/availability$/)) return bookings.availability({
    startDate: /** @type {Date} */ (requiredDate(req.q('startDate'))),
    startTime: parseTime(req.q('startTime') ?? ''),
    endDate: parseDate(req.q('endDate') ?? ''),
    endTime: parseTime(req.q('endTime') ?? ''),
    excludeId: int(req.q('excludeId')) ?? null,
  });
  if (is('GET', /^\/bookings\/\d+$/)) return bookings.details(/** @type {number} */ (id));
  if (is('POST', /^\/bookings$/)) return bookings.save(await req.json(), null, who);
  if (is('PUT', /^\/bookings\/\d+$/)) return bookings.save(await req.json(), id, who);
  if (is('POST', /^\/bookings\/\d+\/cancel$/)) {
    const body = await req.json();
    return bookings.cancel(/** @type {number} */ (id), typeof body.reason === 'string' ? body.reason : undefined, body.refund, who);
  }
  // Payments of a booking: receive (partial or full), refund
  if (is('POST', /^\/bookings\/\d+\/payments$/)) return payments.receive(/** @type {number} */ (id), await req.json(), who);
  if (is('POST', /^\/bookings\/\d+\/refunds$/)) return payments.refund(/** @type {number} */ (id), await req.json(), who);
  if (is('POST', /^\/bookings\/\d+\/complete$/)) return bookings.complete(/** @type {number} */ (id));

  // Pending payments, payment corrections
  if (is('GET', /^\/payments\/pending$/)) return payments.pending({
    search: req.q('search'), groundType: ground(), paymentStatus: payStatus(),
    from: parseDate(req.q('from') ?? ''), to: parseDate(req.q('to') ?? ''),
  });
  // Receipts (PDF with the company logo): open in the browser to print, or ?download=1 to save
  const receipt = (/** @type {{ content: Buffer, fileName: string }} */ r) =>
    ({ file: r.content, fileName: r.fileName, contentType: 'application/pdf', inline: req.q('download') !== '1' });
  if (is('GET', /^\/bookings\/\d+\/receipt$/)) return receipt(await bookingReceipt(/** @type {number} */ (id)));
  if (is('GET', /^\/payments\/\d+\/receipt$/)) return receipt(await paymentReceipt(/** @type {number} */ (id)));
  if (is('GET', /^\/payments\/\d+\/history$/)) return history('Payment', /** @type {number} */ (id));
  if (is('PUT', /^\/payments\/\d+$/)) return payments.update(/** @type {number} */ (id), await req.json(), who);
  if (is('POST', /^\/payments\/\d+\/void$/)) return payments.voidPayment(/** @type {number} */ (id), await req.json(), who);

  // Expense categories and entries
  if (is('GET', /^\/expense-categories$/)) return expenses.categories();
  if (is('POST', /^\/expense-categories$/)) return expenses.createCategory(await req.json(), who);
  if (is('PUT', /^\/expense-categories\/\d+$/)) return expenses.updateCategory(/** @type {number} */ (id), await req.json(), who);
  if (is('DELETE', /^\/expense-categories\/\d+$/)) return expenses.deleteCategory(/** @type {number} */ (id), who);
  if (is('GET', /^\/expenses$/)) return expenses.list({
    from: parseDate(req.q('from') ?? ''), to: parseDate(req.q('to') ?? ''), categoryId: int(req.q('categoryId')),
    type: pickKey(expenses.TRANSACTION_TYPES, req.q('type')), mode: pickKey(PAYMENT_MODES, req.q('mode')),
    search: req.q('search'), includeDeleted: req.q('includeDeleted') === 'true',
  });
  if (is('GET', /^\/expenses\/\d+$/)) return expenses.get(/** @type {number} */ (id));
  if (is('POST', /^\/expenses$/)) return expenses.create(await req.json(), who);
  if (is('PUT', /^\/expenses\/\d+$/)) return expenses.update(/** @type {number} */ (id), await req.json(), who);
  if (is('DELETE', /^\/expenses\/\d+$/)) return expenses.remove(/** @type {number} */ (id), await req.json(), who);
  if (is('POST', /^\/expenses\/\d+\/restore$/)) return expenses.restore(/** @type {number} */ (id), who);

  // Ledger (general, customer-wise, booking-wise) and financial reports
  const ledgerQuery = () => ({
    from: parseDate(req.q('from') ?? ''), to: parseDate(req.q('to') ?? ''), category: req.q('category'),
    type: pickKey(expenses.TRANSACTION_TYPES, req.q('type')), customerId: int(req.q('customerId')), bookingId: int(req.q('bookingId')),
  });
  if (is('GET', /^\/ledger$/)) return ledger(ledgerQuery());
  if (is('GET', /^\/ledger\/export$/)) return exportFile(req, await ledgerReport(ledgerQuery()), 'ledger');
  if (is('GET', /^\/finance-options$/)) return {
    groundTypes: Object.entries(GROUND_TYPES).map(([value, label]) => ({ value, label })),
    paymentModes: Object.entries(PAYMENT_MODES).map(([value, label]) => ({ value, label })),
    paymentStatuses: Object.entries(PAYMENT_STATUS).map(([value, label]) => ({ value, label })),
    ledgerCategories: await categoryOptions(),
  };
  const financeFilter = () => ({
    type: req.q('type'), from: parseDate(req.q('from') ?? ''), to: parseDate(req.q('to') ?? ''), categoryId: req.q('categoryId'),
    groundType: ground(), receivedBy: req.q('receivedBy'), mode: pickKey(PAYMENT_MODES, req.q('mode')),
    transactionType: pickKey(expenses.TRANSACTION_TYPES, req.q('transactionType')), paymentStatus: payStatus(), search: req.q('search'),
  });
  if (is('GET', /^\/finance-reports$/)) return finance.build(financeFilter());
  if (is('GET', /^\/finance-reports\/export$/)) {
    const r = await finance.build(financeFilter());
    return exportFile(req, r, `${r.type}-report`);
  }

  // Dashboard, calendar, reports
  if (is('GET', /^\/dashboard$/)) return dashboard(int(req.q('year')));
  if (is('GET', /^\/calendar\/month$/)) return calendarMonth(int(req.q('year')), int(req.q('month')));
  if (is('GET', /^\/calendar\/year$/)) return calendarYear(int(req.q('year')));
  if (is('GET', /^\/calendar\/day$/)) return calendarDay(/** @type {Date} */ (requiredDate(req.q('date'))));
  const filter = () => ({
    type: req.q('type'), fromDate: parseDate(req.q('fromDate') ?? ''), toDate: parseDate(req.q('toDate') ?? ''),
    month: req.q('month'), customer: req.q('customer'), status: bookings.parseStatus(req.q('status')), groundType: ground(),
  });
  if (is('GET', /^\/reports$/)) return report(filter());
  if (is('GET', /^\/reports\/export$/)) {
    const { content, fileName } = await exportExcel(filter());
    return { file: content, fileName };
  }
  throw apiNotFound();
}

/** Excel (default) or PDF (?format=pdf) of a report structure. */
async function exportFile(/** @type {Request} */ req, /** @type {any} */ report, /** @type {string} */ base) {
  if (req.q('format') === 'pdf') return { file: await toPdf(report), fileName: fileName(base, 'pdf'), contentType: 'application/pdf' };
  return { file: await toExcel(report), fileName: fileName(base, 'xlsx') };
}

/** The ledger in the report structure used for Excel / PDF. */
async function ledgerReport(/** @type {Parameters<typeof ledger>[0]} */ q) {
  const l = await ledger(q);
  const { fmtDate } = await import('./_lib/dates.js');
  return {
    title: q.bookingId ? 'Booking Payment Ledger' : q.customerId ? 'Customer Ledger' : 'Ledger',
    periodText: `${q.from ? fmtDate(q.from) : 'Beginning'} to ${q.to ? fmtDate(q.to) : 'today'}`,
    summary: [
      { label: 'Opening balance', value: l.openingBalance, type: 'money' }, { label: 'Total debit', value: l.totalDebit, type: 'money' },
      { label: 'Total credit', value: l.totalCredit, type: 'money' }, { label: 'Closing balance', value: l.closingBalance, type: 'money' },
    ],
    sections: [{
      title: 'Transactions',
      columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'number', label: 'Txn No.' }, { key: 'description', label: 'Description' },
        { key: 'category', label: 'Category' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' },
        { key: 'balance', label: 'Balance', type: 'money' }],
      rows: [{ date: '', number: '', description: 'Opening balance', category: '', balance: l.openingBalance }, ...l.rows],
      totals: { description: 'Totals / closing balance', debit: l.totalDebit, credit: l.totalCredit, balance: l.closingBalance },
    }],
  };
}

/** POST /api/auth/login { userNameOrEmail, password, rememberMe } */
async function login(/** @type {Request} */ req, /** @type {Response} */ res, /** @type {Buffer} */ k) {
  const body = await req.json();
  const login = typeof body.userNameOrEmail === 'string' ? body.userNameOrEmail : '';
  const password = typeof body.password === 'string' ? body.password : '';
  /** @type {Record<string, string[]>} */
  const errors = {};
  if (!login.trim()) errors.UserNameOrEmail = ['Please enter your username or email.'];
  if (!password.trim()) errors.Password = ['Please enter your password.'];
  if (Object.keys(errors).length) throw validationProblem(errors);

  const invalid = () => validationProblem({ '': ['Invalid username/email or password.'] });   // never says which part was wrong
  const { adminUsers } = await collections();
  const name = login.trim();
  // Matches ignore case: the collection's default collation is case-insensitive, like SQL Server.
  const admin = await adminUsers.findOne({ isActive: true, $or: [{ username: name }, { email: name }] });
  if (!admin) throw invalid();
  const check = await verifyPassword(admin.passwordHash, password);
  if (check === 'failed') throw invalid();

  /** @type {Record<string, unknown>} */
  const set = { lastLoginDate: now() };
  if (check === 'rehash') set.passwordHash = await hashPassword(password);
  await adminUsers.updateOne({ _id: admin._id }, { $set: set });

  const user = { id: admin._id, fullName: admin.fullName, email: admin.email, username: admin.username };
  writeSession(res, req, k, user, body.rememberMe === true);
  // The CSRF token is tied to the user, so issue a new one for the logged-in admin.
  issueXsrf(res, req, k, user);
  return userDto(user);
}
