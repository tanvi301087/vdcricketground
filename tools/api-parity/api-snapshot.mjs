#!/usr/bin/env node
/**
 * API parity check: records every read-only API response of a running Party Plot Booking app,
 * so the SQL Server version and the MongoDB version can be compared on the same data.
 *
 *   node api-snapshot.mjs snapshot <baseUrl> <out.json> [user] [password]
 *   node api-snapshot.mjs compare  <before.json> <after.json>
 *
 * Only GET requests are sent (plus the login), so the data is never changed.
 * Requires Node.js 18+ (built-in fetch).
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , mode, a, b, user = 'admin', password = 'Admin@123'] = process.argv;

if (mode === 'snapshot') await snapshot(a, b);
else if (mode === 'compare') compare(a, b);
else {
  console.error('Usage: api-snapshot.mjs snapshot <baseUrl> <out.json> [user] [password] | compare <before.json> <after.json>');
  process.exit(2);
}

async function snapshot(baseUrl, outFile) {
  const jar = new Map();
  const call = async (path, init = {}) => {
    const headers = { 'X-Requested-With': 'XMLHttpRequest', ...(init.headers ?? {}) };
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(baseUrl + path, { ...init, headers, redirect: 'manual' });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const type = res.headers.get('content-type') ?? '';
    const body = type.includes('json') ? await res.json() : `<${type} ${(await res.arrayBuffer()).byteLength} bytes>`;
    return { status: res.status, body };
  };

  await call('/api/auth/me');
  const login = await call('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(jar.get('XSRF-TOKEN') ?? '') },
    body: JSON.stringify({ userNameOrEmail: user, password }),
  });
  if (login.status !== 200) throw new Error(`Login failed: ${login.status} ${JSON.stringify(login.body)}`);

  const results = {};
  const get = async (path) => {
    if (path in results) return results[path].body;
    results[path] = await call(path);
    return results[path].body;
  };

  // Customers: every page, every customer, searches
  const custIds = new Set();
  for (let p = 1; ; p++) {
    const page = await get(`/api/customers?page=${p}`);
    page.items.forEach((c) => custIds.add(c.id));
    if (p >= page.totalPages) break;
  }
  await get('/api/customers/lookup');
  for (const id of custIds) await get(`/api/customers/${id}`);
  for (const s of ['a', 'A', 'RAM', '98', '+91', 'zzz-none', '(', 'Customer 1', 'પટેલ']) await get(`/api/customers?search=${encodeURIComponent(s)}`);
  await get('/api/customers/999999');

  // Bookings: every page, every booking, filters
  const bookings = [];
  for (let p = 1; ; p++) {
    const page = await get(`/api/bookings?page=${p}`);
    bookings.push(...page.items);
    if (p >= page.totalPages) break;
  }
  for (const bk of bookings) await get(`/api/bookings/${bk.id}`);
  for (const st of ['Pending', 'Confirmed', 'Completed', 'Cancelled']) await get(`/api/bookings?status=${st}`);
  for (const s of ['wedding', 'PPB-', 'ppb-2026', 'Event 1', '98', 'xyz-none']) await get(`/api/bookings?search=${encodeURIComponent(s)}`);
  const days = [...new Set(bookings.flatMap((bk) => [bk.startDateTime, bk.endDateTime].map((d) => String(d).slice(0, 10))))].sort();
  const someDays = days.length > 40 ? days.filter((_, i) => i % Math.ceil(days.length / 40) === 0) : days;
  for (const d of someDays) {
    await get(`/api/bookings?date=${d}`);
    await get(`/api/calendar/day?date=${d}`);
    await get(`/api/bookings/availability?startDate=${d}`);
    await get(`/api/bookings/availability?startDate=${d}&startTime=10:00&endDate=${d}&endTime=18:00`);
    await get(`/api/reports?type=daily&fromDate=${d}`);
  }
  await get('/api/bookings/999999');

  // Dashboard, calendar, reports
  const years = [...new Set(days.map((d) => +d.slice(0, 4)))];
  const thisYear = new Date().getFullYear();
  for (const y of new Set([...years, thisYear, thisYear + 1])) {
    await get(`/api/dashboard?year=${y}`);
    await get(`/api/calendar/year?year=${y}`);
  }
  await get('/api/dashboard');
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const someMonths = months.length > 30 ? months.filter((_, i) => i % Math.ceil(months.length / 30) === 0) : months;
  for (const m of new Set([...someMonths, new Date().toISOString().slice(0, 7)])) {
    const [y, mo] = m.split('-');
    await get(`/api/calendar/month?year=${y}&month=${+mo}`);
    await get(`/api/reports?type=monthly&month=${m}`);
    for (const t of ['datewise', 'customer', 'status', 'payment']) {
      const from = `${m}-01`;
      const to = `${m}-28`;
      await get(`/api/reports?type=${t}&fromDate=${from}&toDate=${to}`);
      await get(`/api/reports?type=${t}&fromDate=${from}&toDate=${to}&status=Cancelled`);
      await get(`/api/reports?type=${t}&fromDate=${from}&toDate=${to}&customer=a`);
    }
  }
  if (years.length) {
    const from = `${Math.min(...years)}-01-01`;
    const to = `${Math.max(...years)}-12-31`;
    for (const t of ['datewise', 'customer', 'status', 'payment']) await get(`/api/reports?type=${t}&fromDate=${from}&toDate=${to}`);
  }
  await get('/api/calendar/month');
  await get('/api/calendar/year');

  writeFileSync(outFile, JSON.stringify(results, null, 1));
  console.log(`${Object.keys(results).length} responses saved to ${outFile} (${custIds.size} customers, ${bookings.length} bookings)`);
}

function compare(beforeFile, afterFile) {
  const before = JSON.parse(readFileSync(beforeFile, 'utf8'));
  const after = JSON.parse(readFileSync(afterFile, 'utf8'));
  // Values that legitimately differ between two runs (request ids, generated-at times).
  const ignore = new Set(['traceId', 'generatedAt']);
  let same = 0;
  let precisionOnly = 0;
  const diffs = [];
  // MongoDB stores dates to the millisecond; SQL Server's datetime2 keeps 100 ns.
  // "…11.7921721" and "…11.792" are the same moment at MongoDB's precision.
  const isoTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?$/;
  const toMs = (v) => {
    const [base, frac = ''] = v.split('.');
    return `${base}.${(frac + '000').slice(0, 3)}`;
  };
  const walk = (x, y, path) => {
    if (typeof x !== typeof y || Array.isArray(x) !== Array.isArray(y) || (x === null) !== (y === null)) {
      diffs.push(`${path}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
      return;
    }
    if (x && typeof x === 'object') {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) if (!ignore.has(k)) walk(x[k], y[k], `${path}.${k}`);
    } else if (x !== y) {
      if (typeof x === 'string' && isoTime.test(x) && isoTime.test(y) && toMs(x) === toMs(y)) precisionOnly++;
      else diffs.push(`${path}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
    }
  };
  for (const url of Object.keys(before)) {
    if (!(url in after)) {
      diffs.push(`${url}: missing in second snapshot`);
      continue;
    }
    const n = diffs.length;
    walk(before[url], after[url], url);
    if (diffs.length === n) same++;
  }
  for (const url of Object.keys(after)) if (!(url in before)) diffs.push(`${url}: only in second snapshot`);
  console.log(`${same} of ${Object.keys(before).length} responses identical` +
    (precisionOnly ? ` (${precisionOnly} timestamp value(s) differ only below one millisecond, as expected).` : '.'));
  if (diffs.length) {
    console.log(`${diffs.length} difference(s):`);
    diffs.slice(0, 200).forEach((d) => console.log('  ' + d));
    process.exit(1);
  }
  console.log('PASS: no differences.');
}
