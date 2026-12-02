# Party Plot Booking Management System

**Frontend:** React 19 · TypeScript · Vite · React Router · Axios · React Hook Form + Zod · Bootstrap 5
**Backend:** ASP.NET Core 8 Web API · C# · Entity Framework Core 8 · SQL Server

An admin panel for managing a single party plot: customers, bookings (including multi-day events), a
colour-coded availability calendar, a dashboard, and reports with Excel export and printing.

> The frontend was migrated from ASP.NET MVC (Razor) to React. Business logic, database and login are
> unchanged. See `docs/MIGRATION_PLAN.md`, `docs/BACKEND_API_CHANGES.md` and `docs/MIGRATION_TEST_RESULTS.md`.

---

## 1. Requirements

- .NET 8 SDK
- Node.js 20 or newer (only to build or develop the frontend; the server doesn't need Node at runtime)
- SQL Server (LocalDB, Express, Developer or full edition)

## 2. Quick start (run the complete app)

1. Set your SQL Server connection string in `appsettings.json` (`ConnectionStrings:DefaultConnection`).
   The default uses LocalDB (ships with Visual Studio):
   ```
   Server=(localdb)\MSSQLLocalDB;Database=PartyPlotBookingDb;Trusted_Connection=True;MultipleActiveResultSets=true;TrustServerCertificate=True
   ```
   For SQL Server Express: `Server=.\SQLEXPRESS;Database=PartyPlotBookingDb;Trusted_Connection=True;TrustServerCertificate=True`
2. Build the React app once (it is written into `wwwroot`):
   ```
   cd ClientApp
   npm install
   npm run build
   cd ..
   ```
3. Start the app:
   ```
   dotnet run
   ```
   On first start it **creates the database automatically** (EF Core migrations) and the default admin.
4. Open the URL shown in the console (e.g. https://localhost:7180) and log in:

   | Username | Password    |
   |----------|-------------|
   | `admin`  | `Admin@123` |

   You can also log in with the email `admin@partyplot.local`. **Change the default password** in
   `appsettings.json` → `DefaultAdmin:Password` *before the first run* (it is used only when the
   AdminUsers table is empty).

## 3. Development (hot reload)

Run the API and the Vite dev server side by side:

```
dotnet run
```

```
cd ClientApp
npm run dev
```

Open http://localhost:5173. Vite forwards every `/api` request to the .NET app (`BACKEND_URL`, default
`https://localhost:7180`), so cookies and CSRF protection work exactly as in production.

### Frontend environment settings

`ClientApp/.env.example` lists them. Copy it to `ClientApp/.env.local` to override.

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `/api` | API base path (same origin) |
| `BACKEND_URL` | `https://localhost:7180` | development only: where Vite forwards `/api` |

Never put secrets in these files: anything named `VITE_*` ends up in the browser. Connection strings and
the default admin stay in the .NET `appsettings.json` / environment variables.

## 4. Deployment

```
dotnet publish -c Release -o ./publish
```

This also runs `npm ci` and `npm run build` and puts the React app into `publish/wwwroot`. Deploy the
`publish` folder like any ASP.NET Core 8 app (IIS with the .NET 8 Hosting Bundle, a Windows service, or
Linux + Kestrel behind a reverse proxy). One site serves both the React pages and the `/api` endpoints,
so no CORS configuration is needed. Set the connection string with an environment variable in production:

```
ConnectionStrings__DefaultConnection="Server=...;Database=PartyPlotBookingDb;..."
```

Use HTTPS in production. The login cookie is marked Secure automatically on HTTPS requests.

### Installable app (PWA)

The React app is a Progressive Web App. On a phone or computer, open the site over **HTTPS** and choose
**Install app** in the user menu (Chrome/Edge/Android) or **Share → Add to Home Screen** (iPhone/iPad).

- The app's own files (pages, scripts, styles, icons) are cached, so it opens fast and even offline.
- **`/api` is never cached.** Bookings, customers and the login always come live from the server; while
  offline, a bar at the bottom says that data can't be loaded or saved.
- After a deployment, open apps show **"Update available"**; the admin clicks **Reload** when ready.
- Icons are in `ClientApp/public/` and drawn from `public/pwa-icon.svg`. The app name, colours and
  shortcuts are in the `VitePWA({ manifest })` block of `ClientApp/vite.config.ts`.
- Installation needs HTTPS (or `localhost`); `npm run dev` does not register the service worker, use
  `npm run build` and `npm run preview` to try it.

## 5. Database and migrations

The app applies migrations on start-up. To manage them by hand:

```
dotnet tool install --global dotnet-ef --version 8.0.11
```

```
dotnet ef database update
```

```
dotnet ef migrations add <Name>
```

A DBA can instead run `Database/PartyPlotBooking.sql` (idempotent script of all migrations) in SSMS.

| Table | Key columns |
|---|---|
| **AdminUsers** | Id, FullName, Username (unique), Email (unique), PasswordHash (PBKDF2), IsActive, CreatedDate, LastLoginDate |
| **Customers** | Id, CustomerName, MobileNumber (unique), Email, Address, City, CreatedDate, ModifiedDate |
| **Bookings** | Id, BookingNumber (unique), CustomerId (FK, `NO ACTION`), EventName, StartDateTime, EndDateTime, TotalAmount, AdvanceAmount, RemainingAmount, Status, Notes, CreatedDate, ModifiedDate. Check constraints: end > start, 0 ≤ advance ≤ total |

## 6. Business rules

| Rule | Where |
|---|---|
| No overlapping active bookings (`existing.Start < new.End && new.Start < existing.End`); back-to-back allowed | `Services/BookingService.cs`, checked in a serializable transaction |
| Multi-day events (up to 31 days) and events past midnight | `BookingService` + booking form |
| Cancelled bookings free the slot; **Pending bookings hold it** | `BookingService.GetConflictsAsync` |
| Remaining = Total − Advance; Advance ≤ Total | server (always recalculated) + form (live) + DB constraint |
| Booking number `PPB-<year>-<0001>` | `BookingService.GenerateBookingNumberAsync` |
| Customer can't be deleted while they have bookings | `CustomerService.DeleteAsync` (API returns 409) |
| Unique mobile number | `CustomerService` + unique index |
| Totals and dashboard figures exclude cancelled bookings | `DashboardService`, `ReportService` |

Validation messages are identical in the browser (`ClientApp/src/validations/schemas.ts`) and on the
server, which always has the final say.

## 7. Booking calendar

`/calendar` (month) and `/calendar/year` (12 months). Green = available, red = booked, yellow = pending
only, grey = only cancelled (free again), black badge/dot = more than one booking. Multi-day events show on
every day ("From 10 AM", "All day", "Until 2 PM"). Click a date (or press Enter) to see its bookings and
book it.

## 8. Project structure

```
PartyPlotBooking/
├── Program.cs                  # services, cookie auth, CSRF, API, React hosting
├── Controllers/Api/            # JSON API used by React (thin, call the services)
├── Services/                   # all business logic (booking rules, customers, calendar, dashboard, reports, auth)
├── Api/                        # response DTOs + mapping
├── Data/  Models/  ViewModels/ # EF Core context + seeding, entities, request/result models
├── Helpers/                    # formatting (Excel / messages), paging
├── Migrations/  Database/      # EF Core migrations, SQL script
├── wwwroot/                    # React production build (generated by `npm run build`)
├── docs/                       # migration plan, backend changes, test results, screenshots
└── ClientApp/                  # React + TypeScript (Vite)
    ├── src/
    │   ├── services/           # Axios client + one service per module
    │   ├── context/            # auth, flash messages, confirm dialog, page title
    │   ├── routes/             # router, protected routes, menu (with roles)
    │   ├── layouts/            # admin layout (sidebar, top bar)
    │   ├── pages/              # dashboard, customers, bookings, calendar, reports, login
    │   ├── components/         # shared + per-module components
    │   ├── hooks/  utils/  validations/  types/  styles/
    │   └── **/*.test.ts(x)     # unit and component tests (Vitest)
    ├── e2e/                    # end-to-end tests (Playwright)
    └── vite.config.ts  playwright.config.ts  .env.example
```

## 9. Tests

In `ClientApp`:

| Command | What it runs |
|---|---|
| `npm test` | unit + component tests (formatting, validation, form behaviour, protected routes) |
| `npm run typecheck` / `npm run lint` | TypeScript strict check / ESLint |
| `npm run e2e` | end-to-end suite (73 checks) against a running app |

The end-to-end suite needs the app running on an **empty database**. It creates its own data. Install the
browser once with `npx playwright install chromium`, then:

```
E2E_BASE_URL=http://localhost:5173 npm run e2e
```

Use `E2E_BASE_URL=https://localhost:7180` to test the published setup instead.

## 10. Security

- HttpOnly, SameSite login cookie (8-hour sliding session, optional "Remember me"); no tokens in browser storage.
- CSRF protection on every POST/PUT/DELETE (`X-XSRF-TOKEN` header).
- Every API endpoint requires the **Admin** role on the server. The React route guards only control what is shown.
- Passwords are stored as salted PBKDF2 hashes. Login errors don't reveal whether a user exists.
- The login `returnUrl` only accepts local paths.

## 11. Admin accounts

There's no admin-management screen, to keep the app simple.
- **Reset the admin password:** set new values under `DefaultAdmin` in `appsettings.json`, run
  `DELETE FROM AdminUsers`, and restart the app.
- **Add another admin:** insert a row into `AdminUsers` with a `PasswordHash` from
  `new PasswordHasher<AdminUser>().HashPassword(user, "password")`.

## 12. Third-party components (all free / open source, MIT)

EF Core (SQL Server), ClosedXML (Excel export), React, React Router, Axios, React Hook Form, Zod,
react-bootstrap, Bootstrap 5, Bootstrap Icons, Chart.js + react-chartjs-2, Vite, Vitest, Testing Library,
Playwright.
