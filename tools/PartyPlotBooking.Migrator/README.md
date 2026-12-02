# PartyPlotBooking.Migrator

Copies the Party Plot Booking data from SQL Server to MongoDB, then proves the copy is complete and exact.
For the full go-live procedure (rehearsal, cut-over, rollback) see `docs/MONGODB_DEPLOYMENT.md`.

**SQL Server is never changed.** The tool connects with `ApplicationIntent=ReadOnly` and only runs `SELECT`.

## What it does

| Step | Details |
|---|---|
| Detect | Finds the Bookings shape: `BookingDate + StartTime + EndTime` (only `InitialCreate` applied) or `StartDateTime + EndDateTime`. Both are supported. |
| Pre-flight | Row counts; stored procedures/views/functions/triggers; and every rule MongoDB will enforce: orphan bookings, end after start, amount rules, known statuses, empty required text, values that are duplicates when case is ignored. Any **error** stops the migration before anything is written. **Warnings** (e.g. RemainingAmount ≠ Total − Advance, overlapping active bookings) are reported and the rows copied unchanged. |
| Target check | Refuses to write into a MongoDB database that already holds data not written by this tool (unless `--force`). |
| Schema | Creates the collections with the case-insensitive collation, validation rules and indexes (same code as the app: `Data/MongoSchema.cs`). |
| Copy | `adminUsers` → `customers` → `bookings`, in batches (keyset paging by `Id`), each row written as "replace or insert by `_id`". Re-running never duplicates; an interrupted run just continues. Network hiccups are retried. A rejected row is logged with its id and reason; the rest of the batch is still written. |
| Counters | Next ids continue after the highest id SQL Server ever issued (gaps kept); booking-number counters per year. |
| Validate | Compares every field of every record, the record counts, the sums of all three amount columns, every booking's customer reference, and the counters. Ends with **PASS** or **FAIL**. |
| Log | Everything is written to the console and to `migration-<date>-<time>.log`. Passwords are never logged. |

## Requirements

- .NET 8 SDK (comes with Visual Studio 2022).
- Network access to both databases. For MongoDB Atlas, your computer's IP address must be in **Network Access**.
- A MongoDB user that may create collections and change validation rules: use your **Atlas admin user** here,
  not the app's limited `readWrite` user.

## Running it (Windows PowerShell)

From the repository folder (the one with `PartyPlotBooking.csproj`):

```powershell
$env:MIGRATOR_SQL   = "Server=YOUR-PC-NAME;Database=PartyPlotBooking;Integrated Security=True;TrustServerCertificate=True"
$env:MIGRATOR_MONGO = "mongodb+srv://<admin user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority"
dotnet run --project tools/PartyPlotBooking.Migrator -c Release -- --dry-run
```

Environment variables keep the passwords out of your command history. `--sql` and `--mongo` work too.
If the MongoDB password contains special characters (`@ : / ? # [ ] %`), write them URL-encoded (e.g. `@` → `%40`).

| Mode | What happens |
|---|---|
| `--dry-run` | Pre-flight and target check only. Writes nothing. |
| `--migrate` | Pre-flight → target check → schema → copy → counters → validation. |
| `--validate-only` | Compares MongoDB with SQL Server again. Writes nothing. |
| `--schema-only` | Creates or updates collections, validation rules and indexes (needed only if a future version of the app changes them). |

| Option | Default | Meaning |
|---|---|---|
| `--database <name>` | `PartyPlotBooking` | MongoDB database to write to (use e.g. `PartyPlotBooking_Test` for a rehearsal) |
| `--batch-size <n>` | `500` | Rows per batch |
| `--log-dir <folder>` | current folder | Where the log file goes |
| `--force` | off | Write into a database that already has documents not written by this tool (same ids are replaced) |

Exit code: `0` success/PASS · `1` checks failed/FAIL · `2` wrong usage or connection problem.

## Example output (a copy of the live database)

```
INFO  Rows: AdminUsers 1, Customers 2, Bookings 2
INFO  Bookings use the original columns BookingDate + StartTime + EndTime (only the InitialCreate migration was applied). …
OK    No stored procedures, views, functions or triggers.
OK    Pre-flight passed: every row fits the MongoDB rules.
OK    customers: 2 read, 2 inserted, 0 already present (replaced), 0 rejected
OK    counter customers ≥ 4
OK    bookings: SQL 2 rows, MongoDB 2 documents; 2 identical, 0 different, 0 missing, 0 extra
OK    sum of TotalAmount: SQL 315,000.00, MongoDB 315,000.00
===== RESULT: PASS — MongoDB matches SQL Server
```

## Notes

- **Dates:** times are copied as the same clock reading (10:00 stays 10:00). MongoDB keeps dates to the
  millisecond, so a created time like `19:57:51.1877036` becomes `19:57:51.187`; validation compares at that
  precision and the pre-flight tells you how many records this affects. Booking start and end times are whole
  minutes and are not affected.
- **Money:** copied as exact `Decimal128` (`300000.00` stays `300000.00`).
- **Passwords:** admin password hashes are copied unchanged, so existing logins keep working.
- **Not copied:** `__EFMigrationsHistory` (EF bookkeeping). The `meta` collection records when and from where the data was migrated.
