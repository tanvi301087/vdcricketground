# Going live on MongoDB: deployment and rollback

How to move the Party Plot Booking data from SQL Server to MongoDB Atlas and switch the app over, safely
and reversibly. Design: `docs/MONGODB_MIGRATION_DESIGN.md`. Tool details: `tools/PartyPlotBooking.Migrator/README.md`.

**Safety net throughout:** the migration tool only reads SQL Server. Your SQL Server database and its backup
stay exactly as they are, so you can always go back (see "Rollback" at the end).

---

## 0. What you need

| Item | Status / where |
|---|---|
| Full SQL Server backup | Done 03 Dec 2026: `C:\Backups\…_before_mongo.bak` (keep it) |
| MongoDB Atlas cluster | `PartyPlot` (M0) |
| Atlas admin user (for the migration) | your `…_db_user` with `atlasAdmin` |
| Atlas app user (for the running app) | `partyplot_app`, role `readWrite@PartyPlotBooking` |
| Atlas Network Access | your PC's IP address (and later the web server's) |
| .NET 8 SDK | comes with Visual Studio 2022 |
| This version of the code | pulled from GitHub on your PC |

Connection strings: in Atlas, **Connect → Drivers → C#/.NET** shows
`mongodb+srv://<user>:<db_password>@partyplot.xxxxx.mongodb.net/?retryWrites=true&w=majority`.
Put the password in yourself; never commit it or paste it into chats or tickets.

Your SQL Server connection string (Windows login, default instance on your PC):
`Server=DESKTOP-R6S9IU6;Database=PartyPlotBooking;Integrated Security=True;TrustServerCertificate=True`

---

## 1. Mark the current version (for rollback)

In Git Bash, in the repository folder, **before** pulling the MongoDB version:

```bash
git tag pre-mongodb 743bcaf
```

```bash
git push origin pre-mongodb
```

`743bcaf` is the last SQL Server version on `main` (the PWA commit).

---

## 2. Rehearsal (no risk, any time)

Migrate into a **test** database first and try the app on it. Nothing here affects SQL Server or the real
MongoDB database. In **PowerShell**, in the repository folder:

```powershell
$env:MIGRATOR_SQL   = "Server=DESKTOP-R6S9IU6;Database=PartyPlotBooking;Integrated Security=True;TrustServerCertificate=True"
$env:MIGRATOR_MONGO = "mongodb+srv://<admin user>:<password>@partyplot.xxxxx.mongodb.net/?retryWrites=true&w=majority"
```

```powershell
dotnet run --project tools/PartyPlotBooking.Migrator -c Release -- --dry-run --database PartyPlotBooking_Test
```

Expected: `DRY RUN OK — ready to migrate 1 admin user(s), 2 customer(s), 2 booking(s)`.

```powershell
dotnet run --project tools/PartyPlotBooking.Migrator -c Release -- --migrate --database PartyPlotBooking_Test
```

Expected: `RESULT: PASS — MongoDB matches SQL Server`.

Then run the app against the test database (the app user can only use `PartyPlotBooking`, so use the
**admin** connection string for this rehearsal only):

```powershell
dotnet user-secrets set "ConnectionStrings:MongoDb" "mongodb+srv://<admin user>:<password>@partyplot.xxxxx.mongodb.net/?retryWrites=true&w=majority"
dotnet user-secrets set "MongoDb:DatabaseName" "PartyPlotBooking_Test"
dotnet run
```

(If the React app hasn't been built on this PC yet: `cd ClientApp`, `npm install`, `npm run build`, `cd ..` first.)
Open the app, log in with your **existing** admin password, and check the smoke-test list in step 4.
When done, delete the test database in Atlas (Data Explorer → `PartyPlotBooking_Test` → 🗑).

---

## 3. Cut-over (about 10 minutes)

1. **Stop the SQL Server version of the app**, so no bookings are made during the copy.
2. **Optional fresh backup** (the 03 Dec backup is fine if nothing changed since):
   ```sql
   BACKUP DATABASE PartyPlotBooking TO DISK = N'C:\Backups\PartyPlotBooking_cutover.bak' WITH COPY_ONLY, CHECKSUM, INIT;
   ```
3. **Migrate** into the real database (same PowerShell variables as above):
   ```powershell
   dotnet run --project tools/PartyPlotBooking.Migrator -c Release -- --migrate
   ```
   Must end with `RESULT: PASS`. Keep the `migration-….log` file it writes.
4. **Validate once more** (reads only):
   ```powershell
   dotnet run --project tools/PartyPlotBooking.Migrator -c Release -- --validate-only
   ```
5. **Point the app at MongoDB with the limited app user:**
   ```powershell
   dotnet user-secrets set "ConnectionStrings:MongoDb" "mongodb+srv://partyplot_app:<password>@partyplot.xxxxx.mongodb.net/?retryWrites=true&w=majority"
   dotnet user-secrets remove "MongoDb:DatabaseName"
   ```
   On a server, set the environment variable `ConnectionStrings__MongoDb` instead (step 5).
6. **Start the MongoDB version** and do the smoke test (step 4).

---

## 4. Smoke test (5 minutes)

- [ ] Log in with your existing admin username **and** with your email; the password is unchanged.
- [ ] Dashboard figures match what you saw before (with today's data: 1 active booking, total ₹3,00,000,
      advance ₹1,000, remaining ₹2,99,000; the cancelled booking is excluded as always).
- [ ] Customers: both customers listed, ids **1 and 4**; search finds them by name and by mobile.
- [ ] Booking `PPB-2026-0002`: 10 Jan 2027, **07:57 AM – 07:57 PM**, ₹3,00,000, advance ₹1,000, Confirmed.
- [ ] Calendar January 2027 shows 10 Jan as booked; December 2026 shows the cancelled booking in grey.
- [ ] Create a test booking: it gets the next number (`PPB-2026-0003` while it's 2026). Try an overlapping one: "Not available".
- [ ] Reports → Excel export downloads.
- [ ] Cancel the test booking.

---

## 5. Hosting the API online (Render) and connecting the live Vercel site

The React site on Vercel forwards every `/api` call to the API (`ClientApp/vercel.json`). The API runs in a
Docker container built from the `Dockerfile` in the repository (React + .NET; logins survive restarts because
the cookie keys are kept in MongoDB).

1. **Render:** sign up at render.com with GitHub → **New → Web Service** → pick the `vdcricketground` repository.
   Render finds the `Dockerfile` (Language: Docker). Instance type: Free. Region: Singapore (closest to India).
2. **Environment variables** (Render → your service → Environment):

   | Key | Value |
   |---|---|
   | `ConnectionStrings__MongoDb` | `mongodb+srv://partyplot_app:<password>@partyplot.xxxxx.mongodb.net/?retryWrites=true&w=majority` |

   (Time zone, port and HTTPS handling are already set in the Dockerfile.)
3. **Atlas → Network Access → Add IP Address → Allow access from anywhere (`0.0.0.0/0`).** Render's free
   instances have no fixed address. The database stays protected by the `partyplot_app` user's password,
   which can only read and write the `PartyPlotBooking` database.
4. **Deploy** and wait for "Live". Open `https://<your-service>.onrender.com/login`: this address serves the
   whole app by itself, so you can log in here to check.
5. **Connect Vercel:** in `ClientApp/vercel.json` replace `https://YOUR-BACKEND-HOST` with
   `https://<your-service>.onrender.com`, commit and push. Vercel redeploys; the live site now uses MongoDB.

Free Render instances sleep after about 15 minutes without visitors; the first request afterwards takes up to
a minute. A paid instance stays awake.

Other hosts (e.g. Azure App Service) work the same way: set `ConnectionStrings__MongoDb`, set the time zone
(`WEBSITE_TIME_ZONE = India Standard Time` on Windows, `TZ = Asia/Kolkata` on Linux) and allow the host in
Atlas → Network Access.

## 6. Rollback (back to SQL Server)

When: anything important doesn't work and can't be fixed quickly.

1. **Stop the MongoDB version** of the app.
2. **List what changed in MongoDB since the migration** (read-only), so it can be re-entered in SQL Server:
   ```bash
   mongosh "mongodb+srv://<admin user>:<password>@partyplot.xxxxx.mongodb.net/PartyPlotBooking" --file tools/rollback/changes-since-migration.js
   ```
   (`mongosh` is MongoDB's shell: install it from mongodb.com/try/download/shell, or use Atlas → Data Explorer and
   filter `createdDate` / `modifiedDate` after the `migratedAt` time shown in the `meta` collection.)
3. **Deploy the SQL Server version:**
   ```bash
   git checkout pre-mongodb
   ```
   and start it with your original SQL Server connection string (`ConnectionStrings:DefaultConnection`).
   Note: that version upgrades the SQL database to the multi-day booking columns on its first start (EF Core
   `MultiDayEvents` migration), exactly as it always would have.
4. **Re-enter** the customers and bookings listed in step 2.
5. SQL Server was never changed by the migration, so there is nothing else to undo. The `.bak` backup is only
   needed if SQL Server itself is damaged:
   ```sql
   RESTORE DATABASE PartyPlotBooking FROM DISK = N'C:\Backups\…_before_mongo.bak' WITH REPLACE;
   ```

To try MongoDB again later, run the migration again: it replaces the records by id, so nothing is duplicated.
Use `--force` only if the MongoDB database was used by the app in the meantime and you want SQL Server's data
to overwrite records with the same ids.

---

## 7. Troubleshooting

| Message | Fix |
|---|---|
| `MongoDB must run as a replica set` | Use Atlas, or start a local `mongod --replSet rs0` and run `rs.initiate()` once |
| `The MongoDB connection string is missing` | Set `ConnectionStrings:MongoDb` (user secrets) or `ConnectionStrings__MongoDb` (environment) |
| Timeout / `connection refused` to Atlas | Add your IP in Atlas → Network Access |
| `Authentication failed` | Wrong user/password, or special characters not URL-encoded |
| `…validation rules … are out of date and this database user may not change them` | Run the migration tool once with `--schema-only` and the admin user |
| `Target database already holds … documents that were not written by this tool` | You started the app against it before migrating. Use an empty database, or add `--force` |
| Pre-flight `ERROR` lines | The listed SQL rows break a rule MongoDB enforces. Fix them in SQL Server (or ask for help), then run `--dry-run` again |
