# Backend Changes for the React Frontend

Every change made to the .NET backend during the migration. **No database schema change, no new tables,
no new migration, and no business rule changed.** Logic was *moved*, not rewritten. The old Razor pages ran
on the moved code and passed their original 56-check test suite before they were removed (see
`MIGRATION_TEST_RESULTS.md`).

## 1. Logic moved out of the MVC controllers into services

| Service | Code moved from | Notes |
|---|---|---|
| `Services/AuthService.cs` | `AccountController.Login` | password check, re-hash, `LastLoginDate`, claims |
| `Services/CustomerService.cs` | `CustomersController` | search/paging, normalising, unique mobile, delete guard, dropdown lookup |
| `Services/BookingService.cs` (extended) | `BookingsController` | validation, serializable create/update transaction, cancel (with note), complete, availability check, booking list search |
| `Services/CalendarService.cs` | `CalendarController` | month grid, year view, day state colours, day details |
| `Services/DashboardService.cs` | `HomeController.Index` | all counts, sums, monthly summary, lists |
| `Services/ReportService.cs` | `ReportsController` | 6 report types, period rules, totals, Excel workbook (ClosedXML) |
| `Services/ServiceResults.cs` | (new) | `ValidationErrors` / `ServiceResult<T>`: field + form-level messages and Ok / NotFound / Invalid / Conflict outcomes |

## 2. New JSON API (`Controllers/Api/*`)

All endpoints require a logged-in **Admin** (global filter) except those marked anonymous.
POST/PUT/DELETE require the CSRF header `X-XSRF-TOKEN`.

| Method | Route | Replaces | Responses |
|---|---|---|---|
| GET | `/api/auth/me` (anonymous) | the auth cookie check | 200 user · 401. Always (re)issues the `XSRF-TOKEN` cookie |
| POST | `/api/auth/login` (anonymous) | `Account/Login` | 200 user · 400 with the same messages |
| POST | `/api/auth/logout` (anonymous) | `Account/Logout` | 204 |
| GET | `/api/dashboard?year=` | `Home/Index` | 200 |
| GET | `/api/customers?search=&page=` | `Customers/Index` | 200 paged |
| GET | `/api/customers/lookup` | booking form dropdown | 200 |
| GET | `/api/customers/{id}` | `Customers/Details`, `Edit` (GET) | 200 · 404 |
| POST | `/api/customers` | `Customers/Create` (POST) | 200 `{data, message}` · 400 |
| PUT | `/api/customers/{id}` | `Customers/Edit` (POST) | 200 · 400 · 404 |
| DELETE | `/api/customers/{id}` | `Customers/Delete` | 200 · 404 · **409** when the customer has bookings |
| GET | `/api/bookings?search=&date=&status=&page=` | `Bookings/Index` | 200 paged |
| GET | `/api/bookings/{id}` | `Bookings/Details`, `Edit` (GET) | 200 `{booking, sameDay}` · 404 |
| POST | `/api/bookings` | `Bookings/Create` (POST) | 200 · 400 (field errors + form-level conflict messages) |
| PUT | `/api/bookings/{id}` | `Bookings/Edit` (POST) | 200 · 400 · 404 · **409** when cancelled |
| POST | `/api/bookings/{id}/cancel` `{reason}` | `Bookings/Cancel` | 200 · 404 · 409 already cancelled |
| POST | `/api/bookings/{id}/complete` | `Bookings/MarkCompleted` | 200 · 404 · 409 cancelled |
| GET | `/api/bookings/availability?startDate&startTime&endDate&endTime&excludeId` | `Bookings/CheckAvailability` | 200, same response shape as before |
| GET | `/api/calendar/month?year=&month=` | `Calendar/Index` | 200 (day colour state + slot text computed on the server) |
| GET | `/api/calendar/year?year=` | `Calendar/Year` | 200 |
| GET | `/api/calendar/day?date=` | `Calendar/DayBookings` (HTML) | 200 JSON |
| GET | `/api/reports?type&fromDate&toDate&month&customer&status` | `Reports/Index` | 200 |
| GET | `/api/reports/export?…` | `Reports/Export` | 200 `.xlsx` (same workbook) |

Errors use RFC 9457 **ProblemDetails**. Validation errors use `ValidationProblemDetails`: `errors` is keyed
by field name, and the key `""` holds form-level messages such as booking conflicts, which the old pages
showed in the validation summary.

Response DTOs are defined in `Api/ApiDtos.cs` and mapped in `Api/ApiMapper.cs`. Entities are never
serialised directly, which avoids circular references and over-exposure. Dates are `yyyy-MM-dd`; date-times
are local `yyyy-MM-ddTHH:mm:ss` with no time zone, exactly as stored.

## 3. `Program.cs`

| Change | Why |
|---|---|
| Cookie events `OnRedirectToLogin` / `OnRedirectToAccessDenied` return **401/403** for `/api/*` | an SPA can't follow a redirect to an HTML login page |
| `AddAntiforgery(HeaderName = "X-XSRF-TOKEN")` | CSRF token travels in a header (Axios sends it automatically) |
| `ApiBehaviorOptions.SuppressModelStateInvalidFilter = true` | DataAnnotation errors and business-rule errors (e.g. duplicate mobile) are returned **together**, as the old pages showed them |
| `JsonStringEnumConverter` | statuses travel as `"Confirmed"`, like in the database |
| `UseDefaultFiles`, `UseStaticFiles` (1-year cache for hashed `/assets`, `no-cache` for `index.html`) | serves the React build |
| `MapFallback("/api/{**rest}")` → JSON 404, then `MapFallbackToFile("index.html")` | React routes work on refresh and deep links; unknown API paths stay a 404 |
| `UseExceptionHandler()` + `AddProblemDetails()` | unhandled errors return JSON, with no stack traces outside Development |
| Cookie `LoginPath` → `/login` | the React login route |
| **Kept** `AddControllersWithViews` (not `AddControllers`) | the global `AutoValidateAntiforgeryToken` filter needs the services this call registers. Switching to `AddControllers` broke every API call (caught by the tests) |

Unchanged: cookie name, HttpOnly, SameSite=Lax, 8-hour sliding expiry, RememberMe, Admin role policy,
password hashing, the default-admin seeding and the automatic migration on start-up.

## 4. Removed at cutover

- `Views/` (all Razor views, layout, partials)
- MVC page controllers: `Account`, `Home`, `Customers`, `Bookings`, `Calendar`, `Reports`
- `wwwroot/css`, `wwwroot/js`, `wwwroot/lib` (now in `ClientApp/src` and npm packages)
- C# helpers that only the views used (`Fmt.StatusBadge`, `Fmt.InputDate`, `Fmt.EventDates`, `Fmt.EventTimes`,
  `CalendarDay.CssClass`, paging properties used by the Razor pager, `SelectListItem` list on the booking form model)

## 5. Project file

`PartyPlotBooking.csproj` excludes `ClientApp/` from the .NET build. Its `PublishReactApp` target runs
`npm ci` and `npm run build` during `dotnet publish` and includes the output in `wwwroot`.
`dotnet build` / `dotnet run` do not need Node.js. Pass `-p:SkipReactBuild=true` to skip the React build.
