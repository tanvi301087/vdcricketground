# Migration Test Results

Environment: .NET 8 SDK 8.0.134, SQL Server 2022 (Docker), Node 22, Chromium (Playwright 1.63).
Each end-to-end run starts from an **empty database**.

## Summary

| Test | Scope | Result |
|---|---|---|
| Original MVC suite, run on the moved services (before cutover) | Proves moving logic into services changed nothing | **56 / 56 passed** |
| API checks (curl) | Auth, CSRF, 401/404/409, validation messages, all modules, Excel | **23 / 23 as expected** |
| React unit + component tests (Vitest) | Formatting parity with C#, timezone safety, Zod rules, pagination, protected routes, booking form | **35 / 35 passed** |
| React end-to-end (Playwright), Vite dev server + .NET API | All 56 original checks ported + 17 new | **73 / 73 passed** |
| React end-to-end, **production setup** (.NET serving the React build, `ASPNETCORE_ENVIRONMENT=Production`) | Same suite | **73 / 73 passed**, 0 errors in the server log |
| `dotnet publish -c Release` | npm ci + Vite build + wwwroot included | passed |
| TypeScript (`tsc -b`, strict) / ESLint (React Hooks rules) | Whole ClientApp | 0 errors / 0 problems |
| Visual comparison: old vs new UI, same data | 9 pages × desktop (1440 px) + mobile (390 px) | identical page sizes, ≤ 1.7 % pixels differ |

## End-to-end results by module (production setup)

| Module | Checks | Passed | Includes |
|---|---|---|---|
| Authentication | 7 | 7 | redirect with returnUrl, required fields, wrong password, login by username and by email, session survives refresh, anonymous API → 401, POST without CSRF → 400 |
| Customers | 8 | 8 | create, client validation, duplicate mobile (server), search + clear, edit, delete with confirmation, pagination (10/page, keeps search) |
| Bookings | 29 | 29 | booking number, remaining amount (live + saved), overlap blocked, back-to-back allowed, advance > total (client and API), end before start, pending blocks, cancel with reason frees slot, cancelled not editable, live availability panel, multi-day (create, middle day blocked, before/after allowed, multi-day overlap, overnight, end date before start, end date follows start), edit + edit into overlap, mark completed, cancel confirmation, delete guard (UI + 409), search by mobile, status filter |
| Booking calendar | 6 | 6 | red/yellow/green states, multiple-booking badge, day popup (name, mobile, event), keyboard Enter, "Book this date" pre-fills form, month navigation + picker, year view |
| Dashboard | 3 | 3 | stat cards, both charts, 12-month summary, year arrows |
| Reports | 11 | 11 | all 6 report types, totals exclude cancelled, old-style `?Type=&FromDate=` links, customer + status filters, Excel download (.xlsx), print layout hides navigation |
| Navigation & routing | 9 | 9 | active menu, old MVC URLs redirect, New Customer → back to booking, 404 page/record, back button, mobile menu + no horizontal scroll, **expired session mid-use → login → back**, no JS errors on 11 pages, logout confirmation |
| **Total** | **73** | **73** | |

Run them with: `cd ClientApp && E2E_BASE_URL=<app url> npm run e2e` (see README).

## Visual comparison (same database, same browser)

Side-by-side images: `docs/screenshots/*-compare.jpg` (left: original Razor UI, right: React).

| Page | Desktop: differing pixels | Mobile: differing pixels |
|---|---|---|
| Login | 0.00 % | 0.02 % |
| Dashboard | 0.12 % | 0.12 % |
| Customers | 0.50 % | 0.00 % |
| Bookings list | 1.71 % | 0.00 % |
| Booking details | 0.11 % | 0.00 % |
| Booking form (edit, multi-day) | 0.16 % | 0.11 % |
| Calendar (month) | 0.30 % | 0.41 % |
| Calendar (year) | 0.10 % | 0.01 % |
| Reports | 0.11 % | 0.00 % |

The remaining differences are spacing of about 4 px: Razor rendered whitespace between inline elements
(the top-bar user button, the row action buttons), which JSX doesn't produce. Layout, colours, fonts and
sizes are identical.

## Problems found by the tests and fixed

| # | Found by | Problem | Fix |
|---|---|---|---|
| 1 | E2E "cancelled booking cannot be edited" | Opening Edit on a cancelled booking looped redirects and lost the message: the effect depended on the flash object, which changes when a message is shown | Flash actions are now stable functions (`useCallback`); effects depend only on them |
| 2 | E2E "delete a customer" | A message for `/customers` was cleared when arriving from `/customers?search=…` (same path, different query) | Flash messages target the exact URL (path + query) |
| 3 | E2E "expired session" | After the session expired, logging in again failed: the browser still held the old user's CSRF token | Login fetches a fresh token (`/api/auth/me`) right before posting |
| 4 | Production smoke test | Every API call returned 500 after switching to `AddControllers` (antiforgery filter services missing) | Kept `AddControllersWithViews` (documented in `Program.cs`) |
| 5 | ESLint (React Compiler rules) | 8 places synced state in effects or read refs during render | Refactored to derived state, keyed uncontrolled forms and `useEffectEvent` |

## Intentional behaviour differences

| Old | New | Reason |
|---|---|---|
| Messages after redirects via TempData | Same alerts via a React flash context | No server round trip |
| Full page reload on every click | Client-side navigation | SPA |
| Some rules (advance > total, end before start, past start date) shown only after the server round trip | Shown instantly as well, **same wording**; the server still enforces them | Faster feedback, no rule changed |
| Framework 404 page | Styled "Page not found" inside the layout | Consistent UI |
| Calendar popup loaded as server HTML | Rendered from JSON | Same content |
