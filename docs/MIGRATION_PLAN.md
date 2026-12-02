# Party Plot Booking: React Frontend Migration Plan

Status: **Completed.** All modules migrated, Razor UI removed, all tests passing (see `MIGRATION_TEST_RESULTS.md`).

Decisions confirmed by the project owner:

| Decision | Choice |
|---|---|
| Authentication | Keep the existing HttpOnly cookie auth + antiforgery (no JWT) |
| Hosting | React build served by the existing .NET app (one deployment, same origin) |
| Old Razor UI | Removed at cutover, after React passes the parity tests |
| Pace | All modules in order, each tested before the next |

Scope: replace the Razor MVC frontend with a React + TypeScript SPA. Keep the .NET backend, the business rules and the SQL Server database.

---

## 1. Analysis of the existing solution

### 1.1 Technology and structure

| Layer | Current implementation |
|---|---|
| Framework | ASP.NET Core 8 MVC (`PartyPlotBooking.csproj`), single project |
| Data | EF Core 8 + SQL Server; `AppDbContext`; 2 migrations (`InitialCreate`, `MultiDayEvents`) |
| Tables | `AdminUsers`, `Customers`, `Bookings` (FK `Bookings.CustomerId → Customers.Id`, `ON DELETE NO ACTION`) |
| Business service | `Services/BookingService` (overlap check, range queries, booking-number generator) |
| Other logic | Inside the controllers: validation (`BookingsController.ValidateBookingAsync`), dashboard queries (`HomeController`), calendar grid building (`CalendarController.BuildMonth`), report building and Excel export (`ReportsController`), customer normalising and duplicate check (`CustomersController`) |
| UI | 20 Razor views + 4 partials, Bootstrap 5.3, Bootstrap Icons, Chart.js 4, jQuery Validation (unobtrusive), `site.css`, `site.js`, `booking-form.js` |
| Auth | Cookie authentication (`PartyPlot.Auth`, HttpOnly, SameSite=Lax, 8 h sliding expiry), `PasswordHasher` (PBKDF2) against `AdminUsers` |
| Authorization | Global `AuthorizeFilter` requiring an authenticated user in role **Admin**; `[AllowAnonymous]` only on `AccountController` and `Home/Error` |
| CSRF | Global `AutoValidateAntiforgeryTokenAttribute` on all POSTs |
| Excel | ClosedXML (MIT), generated server-side |

### 1.2 Pages, actions and what each one depends on

| # | Page / action | Returns | Server logic it uses | JSON API today? |
|---|---|---|---|---|
| 1 | `GET/POST Account/Login` | View / redirect | PasswordHasher verify + rehash, LastLoginDate update, claims (Id, FullName, Email, Username, Role=Admin), RememberMe → persistent cookie, safe `returnUrl` | ❌ |
| 2 | `POST Account/Logout` | redirect | SignOut, flash message | ❌ |
| 3 | `GET Home/Index?year=` (Dashboard) | View | 12 counts and sums, monthly summary (by start month), today list (events running today), recent 6, upcoming 6, year navigation | ❌ |
| 4 | `GET Customers?search&page` | View | name/mobile search, paging (10), booking count per row | ❌ |
| 5 | `GET Customers/Details/{id}` | View | customer + bookings (newest first) + active totals | ❌ |
| 6 | `GET/POST Customers/Create?returnTo=booking` | View / redirect | trim and normalise, unique-mobile check, redirect to New Booking when `returnTo=booking` | ❌ |
| 7 | `GET/POST Customers/Edit/{id}` | View / redirect | same validation, ModifiedDate | ❌ |
| 8 | `POST Customers/Delete/{id}` | redirect | blocked when the customer has bookings | ❌ |
| 9 | `GET Bookings?search&date&status&page` | View | search on name/mobile/booking no./event; date filter matches events spanning that day; status filter; paging (10) | ❌ |
| 10 | `GET Bookings/Details/{id}` | View | booking + other bookings on the same day(s) | ❌ |
| 11 | `GET/POST Bookings/Create?customerId&date` | View / redirect | **serializable transaction**, full validation, overlap check, booking-number generation, Remaining = Total − Advance | ❌ |
| 12 | `GET/POST Bookings/Edit/{id}` | View / redirect | same, excluding itself; cancelled bookings can't be edited | ❌ |
| 13 | `POST Bookings/Cancel/{id}` | redirect | status → Cancelled, appends a cancellation note with reason (500-char cap) | ❌ |
| 14 | `POST Bookings/MarkCompleted/{id}` | redirect | status → Completed (not when cancelled) | ❌ |
| 15 | `GET Bookings/CheckAvailability` | **JSON** | range bookings + overlap flags + message | ✅ reusable as-is |
| 16 | `GET Calendar?year&month` | View | 6-week grid, day state (Available/Booked/Pending/Cancelled), per-day slot text, month summary, upcoming 8 | ❌ |
| 17 | `GET Calendar/Year?year` | View | 12 mini-month grids + totals | ❌ |
| 18 | `GET Calendar/DayBookings?date` | **HTML partial** | bookings that take place on the date | ⚠️ HTML, needs a JSON form |
| 19 | `GET Reports?Type&FromDate&ToDate&Month&Customer&Status` | View | 6 report types, period rules (daily/monthly/range defaults), totals excluding cancelled, customer-wise and status summaries | ❌ |
| 20 | `GET Reports/Export?…` | **.xlsx file** | ClosedXML workbook | ✅ reusable as-is (download via blob) |
| 21 | `Home/Error` | View | — | n/a (React error boundary) |

### 1.3 Business rules to preserve (single source of truth stays on the server)

1. No overlapping active bookings. Overlap means `existing.Start < new.End && new.Start < existing.End` on full date-times, so back-to-back bookings are allowed.
2. Cancelled bookings never block a slot. Pending bookings **do** block.
3. Multi-day and past-midnight events are allowed, up to 31 days.
4. The start date can't be in the past on create (edit is allowed). The end date can't be before the start date, and the end must be after the start.
5. Advance ≥ 0, Total ≥ 1, Advance ≤ Total. Remaining = Total − Advance, computed on the server.
6. Booking number format is `PPB-<yyyy>-<0001>` (unique index).
7. Mobile numbers are unique and match `^\+?[0-9]{10,14}$`. Spaces are stripped, and empty optional fields are stored as `null`.
8. A customer can't be deleted while they have bookings.
9. Cancelled bookings can't be edited, re-cancelled or completed.
10. Report and dashboard totals exclude cancelled bookings (unless the report is filtered to Cancelled).
11. Serializable transaction around check-then-insert, with a friendly message on a concurrent-save conflict.

### 1.4 Validation today

| Where | What |
|---|---|
| Client (jQuery unobtrusive, from DataAnnotations) | required, string lengths, mobile regex, email, ranges on amounts |
| Client (custom JS hints) | live remaining amount, red advance > total warning, end-date-follows-start-date, duration hint, live availability panel, customer dropdown filter |
| Server only | past start date, end ≤ start, end date < start date, > 31 days, advance > total, customer exists, status ≠ Cancelled, unique mobile, **overlap conflicts** (model-level errors) |

### 1.5 Things the app does **not** have

So these are confirmed as nothing-to-migrate rather than skipped:
- **No file upload or import.** The only file operations are the Excel export (download) and browser printing.
- **Only one role (Admin).** There is no role-based menu visibility today. The React menu will support a `roles` setting per item so this can be added later, but it changes nothing now.
- **Sorting.** Lists have a fixed server-side order (customers by name, bookings by start date descending). There are no clickable column sorts, so none will be added.

---

## 2. Target architecture

```
Browser ──► React SPA (Vite build) ──► /api/* (ASP.NET Core Web API controllers, new, thin)
                                              │
                                              ▼
                              Services (existing logic moved out of the MVC controllers, unchanged)
                                              │
                                              ▼
                                EF Core ──► SQL Server (unchanged schema)
```

- **Same origin.** In production the React build is served by the existing ASP.NET Core app (`wwwroot` + `MapFallbackToFile("index.html")`). In development the Vite dev server proxies `/api` to the .NET app. No CORS and no cross-site cookies are needed.
- **Logic stays in C#.** Business logic is moved, not rewritten, into services used by both the old MVC controllers and the new API controllers. During the migration both UIs run side by side on identical logic, so their behaviour can be compared.

### 2.1 Stack decisions

| Concern | Choice | Reason |
|---|---|---|
| Framework | React 19.3 + TypeScript 6.0 + Vite 8 + React Router 8.5 | latest stable versions. TypeScript is pinned to 6.0.x because the linter (typescript-eslint) does not support TypeScript 7 yet |
| Routing | React Router (data/declarative routes) | as requested |
| HTTP | Axios, one configured instance | interceptors for 401, CSRF header and error normalisation |
| State | **React Context** (auth + flash messages) plus small data hooks per page | Only one piece of global state (the logged-in admin) exists. Everything else is page data from the server. Redux Toolkit would add boilerplate without benefit. |
| Forms | React Hook Form | as requested |
| Validation | **Zod** (+ `@hookform/resolvers`) | TypeScript-first. Schemas mirror the DataAnnotations exactly. Server errors are mapped back into the same fields. |
| UI | **Bootstrap 5.3 + Bootstrap Icons + the existing `site.css` copied as-is**, `react-bootstrap` only for Modal/Dropdown/Alert | keeps the look identical; react-bootstrap avoids fighting Bootstrap's own DOM JavaScript |
| Charts | `chart.js` + `react-chartjs-2` | same library and same chart config as today |
| Tests | Vitest + Testing Library (unit/component); Playwright (end-to-end, the existing 56-check suite ported) | |

### 2.2 Authentication and security

**Recommendation: keep the existing cookie authentication rather than switching to JWT.**

- An HttpOnly cookie can't be read by JavaScript, so an XSS bug can't steal the session. A JWT kept in `localStorage` can be stolen. Same-origin hosting makes cookies the simpler and safer option.
- The login and password logic, 8-hour sliding expiry, RememberMe and the Admin role check are all preserved without change.
- **CSRF:** the existing antiforgery protection is kept. The API issues an `XSRF-TOKEN` cookie, and Axios's built-in XSRF support sends it back as the `X-XSRF-TOKEN` header. The token is refreshed after login and logout, because it is bound to the user, and again just before each login (covers an expired session).
- **401 instead of redirect:** for `/api/*`, the cookie handler returns `401`/`403` instead of a 302 to the login page. The Axios interceptor then clears the auth state and sends the user to `/login?returnUrl=<current page>`, the same behaviour as today.
- **Protected routes:** `<RequireAuth roles={['Admin']}>` wraps every page except `/login`. On app start, `GET /api/auth/me` restores the session after a page refresh.
- **No secrets in React:** the only frontend setting is `VITE_API_BASE_URL` (default `/api`). Connection strings and the default admin stay in `appsettings.json` on the server.
- Login error messages stay the same, generic message ("Invalid username/email or password."), so they don't reveal whether the user exists.

---

## 3. Required backend changes (minimum)

No schema changes and no business-rule changes. Only additions plus moving existing code into services.

### 3.1 Move logic out of the controllers into services (same code, moved)

| New / extended service | Code moved from |
|---|---|
| `BookingService` (extend) | `ValidateBookingAsync`, `CopyToEntity`, the create/update transaction, cancel, mark completed, availability response |
| `CustomerService` (new) | `Normalize`, `CheckDuplicateMobileAsync`, delete guard |
| `DashboardService` (new) | `HomeController.Index` queries |
| `CalendarService` (new) | `BuildMonth`, `GetState`, month and year view building |
| `ReportService` (new) | `BuildReportAsync`, Excel workbook generation |
| `AuthService` (new) | credential check, rehash, claims building |

The MVC controllers then call these services, so the old UI keeps working through the migration.

### 3.2 New API endpoints (`/api`, JSON, camelCase)

| Method & route | Replaces | Notes |
|---|---|---|
| `POST /api/auth/login` | `Account/Login` POST | `{ userNameOrEmail, password, rememberMe }` → user profile, or a 400 with the same messages |
| `POST /api/auth/logout` | `Account/Logout` | |
| `GET /api/auth/me` | (cookie) + hidden form token | `{ id, fullName, email, username, roles }` or 401; always issues the `XSRF-TOKEN` cookie (so no separate antiforgery endpoint is needed) |
| `GET /api/dashboard?year=` | `Home/Index` | |
| `GET /api/customers?search&page` | `Customers/Index` | paged result `{ items, pageIndex, totalPages, totalCount, firstItem, lastItem }` |
| `GET /api/customers/lookup` | dropdown in the booking form | `{ id, text }` list, same text as today |
| `GET /api/customers/{id}` | `Customers/Details`, `Edit` GET | includes bookings and totals |
| `POST /api/customers` · `PUT /api/customers/{id}` | `Create`/`Edit` POST | 400 `ValidationProblemDetails` with field errors |
| `DELETE /api/customers/{id}` | `Customers/Delete` | 409 with the same message when bookings exist |
| `GET /api/bookings?search&date&status&page` | `Bookings/Index` | |
| `GET /api/bookings/{id}` | `Details`, `Edit` GET | includes `sameDay` |
| `POST /api/bookings` · `PUT /api/bookings/{id}` | `Create`/`Edit` POST | 400 with field errors and model-level errors (overlap); 409 when editing a cancelled booking |
| `POST /api/bookings/{id}/cancel` | `Bookings/Cancel` | `{ reason }` |
| `POST /api/bookings/{id}/complete` | `Bookings/MarkCompleted` | |
| `GET /api/bookings/availability` | `Bookings/CheckAvailability` | same parameters and response; same logic |
| `GET /api/calendar/month?year&month` | `Calendar/Index` | day state and slot text **computed on the server**, so no rule is duplicated in TypeScript |
| `GET /api/calendar/year?year` | `Calendar/Year` | |
| `GET /api/calendar/day?date` | `Calendar/DayBookings` | JSON instead of HTML |
| `GET /api/reports?…` | `Reports/Index` | same filter names |
| `GET /api/reports/export?…` | `Reports/Export` | same .xlsx output |

Plus: a cookie-events tweak (401/403 for `/api`), antiforgery header name, `ProblemDetails` for errors, `UseDefaultFiles`/`MapFallbackToFile` for SPA routes, and an MSBuild step that builds the React app on `dotnet publish`.

**Dates over the wire.** The database stores local wall-clock times with no time zone. The API sends `yyyy-MM-dd` for dates and `yyyy-MM-ddTHH:mm:ss` (no `Z`) for date-times. The React code never runs these through `new Date(string)`, which would shift them by the browser's UTC offset. This is a known migration trap and is covered by unit tests.

---

## 4. React project structure

```
PartyPlotBooking/
├── ClientApp/                       ← new React app (excluded from the .NET build items)
│   ├── index.html
│   ├── package.json · tsconfig*.json · vite.config.ts · eslint config
│   ├── .env.example                 VITE_API_BASE_URL=/api
│   ├── e2e/                         Playwright suite (ported 56 checks + React-specific)
│   └── src/
│       ├── main.tsx · App.tsx
│       ├── assets/                  logo / icons
│       ├── styles/                  site.css (copied from wwwroot, unchanged) + small additions
│       ├── routes/                  router config, RequireAuth, route constants
│       ├── layouts/                 AdminLayout (sidebar, topbar, mobile drawer), AuthLayout
│       ├── context/                 AuthContext, FlashContext (TempData equivalent), ConfirmContext, PageTitleContext
│       ├── services/                apiClient.ts (Axios), authService, customerService, bookingService,
│       │                            calendarService, dashboardService, reportService (one file each)
│       ├── hooks/                   useApiQuery (loading/error/reload, stale-response safe), useQueryParams
│       ├── types/                   DTO types matching the API (Customer, Booking, Paged<T>, …)
│       ├── validations/             customerSchema.ts, bookingSchema.ts, loginSchema.ts (Zod)
│       ├── utils/                   format.ts (port of Fmt.cs: ₹ en-IN, dates, EventDates/Times/Period),
│       │                            dates.ts (timezone-safe parsing), errors.ts (ProblemDetails → form errors)
│       ├── components/
│       │   ├── common/              Pagination, StatusBadge, StatCard, ConfirmDialog, Spinner,
│       │   │                        ErrorAlert, EmptyState, SearchBox, PageHeader
│       │   ├── customers/           CustomerForm
│       │   ├── bookings/            BookingForm, CustomerSelect (with filter), AvailabilityPanel,
│       │   │                        PaymentFields, CancelBookingModal, BookingTable
│       │   ├── calendar/            MonthGrid, MiniMonth, CalendarLegend, DayBookingsModal
│       │   ├── dashboard/           MonthlyChart, StatusChart, UpcomingList, RecentBookingsTable
│       │   └── reports/             ReportTabs, ReportFilters, ReportTotals, ReportTable, summaries
│       └── pages/
│           ├── LoginPage · DashboardPage · NotFoundPage
│           ├── customers/           CustomersListPage, CustomerDetailsPage, CustomerCreatePage, CustomerEditPage
│           ├── bookings/            BookingsListPage, BookingDetailsPage, BookingCreatePage, BookingEditPage
│           ├── calendar/            CalendarMonthPage, CalendarYearPage
│           └── reports/             ReportsPage
├── Controllers/Api/                 ← new thin API controllers
├── Services/                        ← logic moved here (section 3.1)
└── … existing backend unchanged
```

### 4.1 Route map (all current URLs and query strings keep working)

| React route | Old MVC URL |
|---|---|
| `/login?returnUrl=` | `/Account/Login` |
| `/` | `/`, `/Home/Index` |
| `/customers?search&page` | `/Customers` |
| `/customers/new?returnTo=booking` | `/Customers/Create` |
| `/customers/:id` · `/customers/:id/edit` | `/Customers/Details/{id}` · `/Customers/Edit/{id}` |
| `/bookings?search&date&status&page` | `/Bookings` |
| `/bookings/new?customerId&date` | `/Bookings/Create` |
| `/bookings/:id` · `/bookings/:id/edit` | `/Bookings/Details/{id}` · `/Bookings/Edit/{id}` |
| `/calendar?year&month` · `/calendar/year?year` | `/Calendar` · `/Calendar/Year` |
| `/reports?type&fromDate&toDate&month&customer&status` | `/Reports` |
| `*` | 404 page (new; MVC showed the framework 404) |

Old-style MVC URLs (`/Bookings/Details/5` and so on) get client-side redirects to the new routes, so bookmarks keep working.

---

## 5. Migration order (module by module)

For each module the steps are: analyse → API + service extraction → React components → validations and workflows → compare with the MVC page side by side → tests → fix → next module.

| Step | Module | Includes |
|---|---|---|
| 0 | **Foundation** | API conventions (ProblemDetails, 401 handling, antiforgery), SPA hosting and dev proxy, React scaffold, Axios client, AuthContext, FlashContext, AdminLayout and sidebar, shared components, `format.ts` with unit tests |
| 1 | **Authentication** | login (incl. RememberMe, returnUrl), logout with confirm dialog, session restore, protected routes, 401 → login |
| 2 | **Customers** | list/search/paging, details, create (with `returnTo=booking`), edit, delete with confirm (disabled when bookings exist) |
| 3 | **Bookings** | list/filters/paging, details (same-day list, print), create/edit form (start/end date+time, end date follows start, duration hint, live remaining, live availability, customer filter, event-type suggestions), server conflict errors, cancel with reason, mark completed |
| 4 | **Booking calendar** | month grid with colours/badges/slot text, month picker, legend, month stats, upcoming list, day popup (incl. "Book this date"), year view, keyboard access |
| 5 | **Dashboard** | 6 stat cards, 3 money cards, monthly bar chart with year arrows, status doughnut, today & upcoming, recent, monthly summary table |
| 6 | **Reports** | 6 tabs, per-type filters, totals, summaries, detail table, Excel download, print layout |
| 7 | **Cutover** | React served at `/`, Razor views and MVC controllers removed (or kept, see question below), full parity run, docs |

---

## 6. Testing and verification plan

1. **Unit tests (Vitest):** `format.ts` (output must match C# `Fmt` exactly, e.g. `₹ 1,50,000.00`, `From 10 AM`, `21 Dec - 23 Dec 2026`), Zod schemas (every rule in 1.3/1.4), ProblemDetails → field-error mapping, timezone-safe date helpers.
2. **Component tests (Testing Library):** BookingForm (remaining amount, end date follows start, advance > total warning), Pagination (keeps query string), ConfirmDialog, RequireAuth.
3. **End-to-end (Playwright, real API and real SQL Server):** port the existing 56-check suite to the React UI, then add React-specific checks: refresh keeps the session, back button behaviour, 401 mid-session returns to login, deep links, old MVC URLs redirect.
4. **Parity comparison:** run the same scenarios against the old MVC UI and the React UI on the same database. Compare business outcomes and screenshots of every page at desktop (1440px) and mobile (390px) width.
5. **Security checks:** CSRF (POST without the header → 400), anonymous API calls → 401, no secrets in the built JS bundle.

Results will be recorded in `docs/MIGRATION_TEST_RESULTS.md`.

---

## 7. Deliverables

React source (`ClientApp/`), API controllers and services, environment config (`.env.example`, `vite.config.ts` proxy), setup and deployment instructions (README update), this migration document plus a backend changes list, and test results.

## 8. Known behaviour differences (intentional or unavoidable)

| Old | New |
|---|---|
| Flash messages via TempData after a redirect | Same alerts, shown through FlashContext after client navigation |
| Full page reload on every action | Client-side navigation; data reloads per page |
| Framework 404 page | Styled "Page not found" page inside the layout |
| Calendar day popup loads server HTML | Popup rendered by React from JSON; identical content |

None of these change functionality or business logic.
