# Party Plot Booking Management System

**Frontend:** React 19 · TypeScript · Vite · React Router · Axios · React Hook Form + Zod · Bootstrap 5
**Backend:** ASP.NET Core 8 Web API · C# · MongoDB (official C# driver)

An admin panel for managing a single party plot: customers, bookings (including multi-day events), a
colour-coded availability calendar, a dashboard, and reports with Excel export and printing.

> The frontend was migrated from ASP.NET MVC (Razor) to React. Business logic, database and login are
> unchanged. See `docs/MIGRATION_PLAN.md`, `docs/BACKEND_API_CHANGES.md` and `docs/MIGRATION_TEST_RESULTS.md`.
>
> **Hosting on Vercel:** the API also exists as a Node.js Vercel Function (`ClientApp/api/`, MongoDB Node.js
> driver), so the React app and the API run together on Vercel with MongoDB Atlas, no .NET server needed.
> Setup: `docs/VERCEL_MONGODB_SETUP.md`.
>
> The database was then moved from SQL Server to **MongoDB** with the API and the React app unchanged.
> Design: `docs/MONGODB_MIGRATION_DESIGN.md` · moving your data and going live: `docs/MONGODB_DEPLOYMENT.md` ·
> test results: `docs/MONGODB_TEST_RESULTS.md`.

---

## 1. Requirements

- .NET 8 SDK
- Node.js 20 or newer (only to build or develop the frontend; the server doesn't need Node at runtime)
- MongoDB 6.0 or newer **running as a replica set**: MongoDB Atlas (the free M0 tier is enough) or a local
  `mongod --replSet rs0`. Booking saves use transactions, which need a replica set.

## 2. Quick start (run the complete app)

1. Set the MongoDB connection string. It contains a password, so keep it **out of** `appsettings.json` and
   use .NET user secrets (stored in your Windows user profile, never committed):
   ```
   dotnet user-secrets set "ConnectionStrings:MongoDb" "mongodb+srv://partyplot_app:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
   ```
   For a local replica set: `mongodb://localhost:27017/?replicaSet=rs0`. The database name is
   `MongoDb:DatabaseName` in `appsettings.json` (default `PartyPlotBooking`). User secrets are read when
   `ASPNETCORE_ENVIRONMENT` is `Development` (as with `dotnet run`); elsewhere set the environment variable
   `ConnectionStrings__MongoDb`.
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
   On first start it **creates the collections, validation rules and indexes** and the default admin.
   To bring over existing SQL Server data, use the migration tool first: `docs/MONGODB_DEPLOYMENT.md`.
4. Open the URL shown in the console (e.g. https://localhost:7180) and log in:

   | Username | Password    |
   |----------|-------------|
   | `admin`  | `Admin@123` |

   You can also log in with the email `admin@partyplot.local`. **Change the default password** in
   `appsettings.json` → `DefaultAdmin:Password` *before the first run* (it is used only when the
   `adminUsers` collection is empty). Migrated databases keep their existing admin and password.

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
ConnectionStrings__MongoDb="mongodb+srv://partyplot_app:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
```

Also on the server:
- **Time zone = India Standard Time.** Booking times are stored as the clock time the admin entered and the
  app uses the server clock for "today". Azure App Service: setting `WEBSITE_TIME_ZONE = India Standard Time`
  (Windows) or `TZ = Asia/Kolkata` (Linux).
- **Atlas → Network Access:** add the server's outbound IP address(es).

Full step-by-step guide, including moving SQL Server data and rolling back: `docs/MONGODB_DEPLOYMENT.md`.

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

## 5. Database (MongoDB)

The app creates or updates everything it needs on start-up (`Data/MongoSchema.cs`); there are no migrations
to run. All design decisions are explained in `docs/MONGODB_MIGRATION_DESIGN.md`.

| Collection | Contents |
|---|---|
| **adminUsers** | `_id` (int), fullName, username (unique), email (unique), passwordHash (PBKDF2), isActive, createdDate, lastLoginDate |
| **customers** | `_id` (int), customerName, mobileNumber (unique), email, address, city, createdDate, modifiedDate, rowVersion |
| **bookings** | `_id` (int), bookingNumber (unique), customerId (→ customers), eventName, startDateTime, endDateTime, totalAmount, advanceAmount, remainingAmount (Decimal128), status, notes, createdDate, modifiedDate |
| counters, locks, meta | next ids and booking numbers, the booking-save lock, schema/migration info |

- Ids stay whole numbers (`/bookings/5`), so URLs and the API are the same as with SQL Server.
- Collections use a **case-insensitive collation**, like SQL Server's `CI` collation: logins, unique
  checks and A–Z sorting ignore upper/lower case.
- Validation rules mirror the old SQL constraints (lengths, required fields, end > start, 0 ≤ advance ≤ total).
- Times are stored as the clock time entered (10:00 stays 10:00); money is exact `Decimal128`.
- `Database/PartyPlotBooking.sql` is the former SQL Server script, kept for reference and for the migration tool.

## 6. Business rules

| Rule | Where |
|---|---|
| No overlapping active bookings (`existing.Start < new.End && new.Start < existing.End`); back-to-back allowed | `Services/BookingService.cs`, checked in a MongoDB transaction behind one shared lock, so simultaneous saves can't double-book |
| Multi-day events (up to 31 days) and events past midnight | `BookingService` + booking form |
| Cancelled bookings free the slot; **Pending bookings hold it** | `BookingService.GetConflictsAsync` |
| Remaining = Total − Advance; Advance ≤ Total | server (always recalculated) + form (live) + MongoDB validation rule |
| Booking number `PPB-<year>-<0001>` | `MongoDbContext.NextBookingNumberAsync` (one counter per year) |
| Customer can't be deleted while they have bookings | `CustomerService.DeleteAsync` in a transaction (API returns 409) |
| Unique mobile number | `CustomerService` + unique index |
| Totals and dashboard figures exclude cancelled bookings | `DashboardService`, `ReportService` |
| Every rupee received is a separate payment record (receipt `RCP-<year>-<0001>`), never overwritten; received = sum of payments; payments ≤ pending; the same form can't be saved twice | `ClientApp/api/_lib/payments.js` (transaction + shared lock) |
| Expenses / other income (Debit / Credit), soft delete with reason, full audit trail | `ClientApp/api/_lib/expenses.js`, `audit.js` |
| Ledger balance = previous + credit − debit; net cash flow = credits − debits; pending money is never counted as cash | `ClientApp/api/_lib/ledger.js`, `finance-reports.js` |

Validation messages are identical in the browser (`ClientApp/src/validations/schemas.ts`) and on the
server, which always has the final say.

See [docs/FINANCE_DESIGN.md](docs/FINANCE_DESIGN.md) for the payments, expenses, ledger and financial reports design.

## Branding (logo and company details)

Everything that shows the company comes from **one folder, `ClientApp/brand/`**:

| File | Used for |
|---|---|
| `brand.json` | Company name, short name, tagline, address, phone, email, website, GSTIN, colours |
| `logo.png` (the file named by `logoFile`) | Sidebar, phone header, login page, print letterhead on every page, booking and payment receipts, PDF reports, Excel exports |

To change the logo, replace `brand/logo.png` (PNG or JPEG; keep the same name or update `logoFile`). To show contact
details on printouts and receipts, fill in `address`, `phone` and `email` in `brand.json`. Empty fields are left out.
The logo is always drawn at a fixed height with its own proportions, so it is never stretched.
The app icons (`public/pwa-*.png`, `apple-touch-icon-180x180.png`, `favicon.png`) are made from the same logo; regenerate
them if the logo changes.

Receipts (PDF, open in the browser to print or share):
`/api/bookings/{id}/receipt` (Booking Receipt) and `/api/payments/{id}/receipt` (Advance Payment Receipt,
Pending Payment Receipt or Refund Voucher, with the amount in words and the balance after that payment).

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
├── Data/  Models/  ViewModels/ # MongoDB context, BSON mapping, schema + seeding; entities; request/result models
├── Helpers/                    # formatting (Excel / messages), paging
├── Database/                   # former SQL Server script (reference only)
├── tools/                      # SQL Server → MongoDB migration tool, API parity checker
├── tests/                      # .NET service tests (MongoDB, concurrency)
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
| `npm run e2e` | end-to-end suite (89 checks) against a running app |

The end-to-end suite needs the app running on an **empty database**. It creates its own data. Install the
browser once with `npx playwright install chromium`, then:

```
E2E_BASE_URL=http://localhost:5173 npm run e2e
```

Use `E2E_BASE_URL=https://localhost:7180` to test the published setup instead.

.NET service tests (MongoDB rules and simultaneous saves) need a MongoDB replica set; each test uses its own
throw-away database:

```
MONGO_TEST_URL="mongodb://localhost:27017/?replicaSet=rs0" dotnet test tests/PartyPlotBooking.Tests
```

`tools/api-parity/api-snapshot.mjs` records every read-only API response of a running app and compares two
recordings (used to prove the MongoDB version answers exactly like the SQL Server version).

## 10. Security

- HttpOnly, SameSite login cookie (8-hour sliding session, optional "Remember me"); no tokens in browser storage.
- CSRF protection on every POST/PUT/DELETE (`X-XSRF-TOKEN` header).
- Every API endpoint requires the **Admin** role on the server. The React route guards only control what is shown.
- Passwords are stored as salted PBKDF2 hashes. Login errors don't reveal whether a user exists.
- The login `returnUrl` only accepts local paths.

## 11. Admin accounts

There's no admin-management screen, to keep the app simple.
- **Reset the admin password:** set new values under `DefaultAdmin` in `appsettings.json`, delete the
  documents in the `adminUsers` collection (Atlas → Data Explorer, or `db.adminUsers.deleteMany({})` in
  mongosh), and restart the app.
- **Add another admin:** insert a document into `adminUsers` with `_id` from
  `db.counters.findOneAndUpdate({_id: "adminUsers"}, {$inc: {seq: 1}}, {returnDocument: "after"}).seq`
  and a `passwordHash` from `new PasswordHasher<AdminUser>().HashPassword(user, "password")`.

## 12. Third-party components (all free / open source)

MongoDB C# Driver (Apache 2.0), ClosedXML (Excel export, MIT), Microsoft.Data.SqlClient (migration tool
only, MIT), xUnit (tests, Apache 2.0), React, React Router, Axios, React Hook Form, Zod,
react-bootstrap, Bootstrap 5, Bootstrap Icons, Chart.js + react-chartjs-2, Vite, Vitest, Testing Library,
Playwright, PDFKit (PDF export, MIT), ExcelJS (MIT), DejaVu Sans and Noto Sans Gujarati fonts (free licences, included in `ClientApp/api/_lib/fonts`).
