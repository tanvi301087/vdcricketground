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
    else if (result && typeof result === 'object' && 'file' in result) res.file(result.file, EXCEL_TYPE, result.fileName);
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
  const known = ['customers', 'bookings', 'dashboard', 'calendar', 'reports'];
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
  if (is('GET', /^\/bookings$/)) return bookings.search({
    search: req.q('search'), date: parseDate(req.q('date') ?? ''), status: bookings.parseStatus(req.q('status')), page: int(req.q('page')) ?? 1,
  });
  if (is('GET', /^\/bookings\/availability$/)) return bookings.availability({
    startDate: /** @type {Date} */ (requiredDate(req.q('startDate'))),
    startTime: parseTime(req.q('startTime') ?? ''),
    endDate: parseDate(req.q('endDate') ?? ''),
    endTime: parseTime(req.q('endTime') ?? ''),
    excludeId: int(req.q('excludeId')) ?? null,
  });
  if (is('GET', /^\/bookings\/\d+$/)) return bookings.details(/** @type {number} */ (id));
  if (is('POST', /^\/bookings$/)) return bookings.save(await req.json(), null);
  if (is('PUT', /^\/bookings\/\d+$/)) return bookings.save(await req.json(), id);
  if (is('POST', /^\/bookings\/\d+\/cancel$/)) {
    const body = await req.json();
    return bookings.cancel(/** @type {number} */ (id), typeof body.reason === 'string' ? body.reason : undefined);
  }
  if (is('POST', /^\/bookings\/\d+\/complete$/)) return bookings.complete(/** @type {number} */ (id));

  // Dashboard, calendar, reports
  if (is('GET', /^\/dashboard$/)) return dashboard(int(req.q('year')));
  if (is('GET', /^\/calendar\/month$/)) return calendarMonth(int(req.q('year')), int(req.q('month')));
  if (is('GET', /^\/calendar\/year$/)) return calendarYear(int(req.q('year')));
  if (is('GET', /^\/calendar\/day$/)) return calendarDay(/** @type {Date} */ (requiredDate(req.q('date'))));
  const filter = () => ({
    type: req.q('type'), fromDate: parseDate(req.q('fromDate') ?? ''), toDate: parseDate(req.q('toDate') ?? ''),
    month: req.q('month'), customer: req.q('customer'), status: bookings.parseStatus(req.q('status')),
  });
  if (is('GET', /^\/reports$/)) return report(filter());
  if (is('GET', /^\/reports\/export$/)) {
    const { content, fileName } = await exportExcel(filter());
    return { file: content, fileName };
  }
  throw apiNotFound();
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
