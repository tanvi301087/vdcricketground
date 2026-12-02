# Party Plot Booking: SQL Server → MongoDB Migration Design

Status: **Approved and implemented** (3 Dec 2026). Test results: `docs/MONGODB_TEST_RESULTS.md`. Going live and rollback: `docs/MONGODB_DEPLOYMENT.md`. Nothing in this design changes or deletes the SQL Server database.

Deliverables covered here: (1) SQL Server analysis, (2) SQL Server → MongoDB mapping, (3) MongoDB collection schemas, plus the plan for (4)–(8).

---

## 1. SQL Server analysis (live database)

Source: inventory run on 03 Dec 2026 against the live database, plus the EF Core code in this repository.

| Item | Finding |
|---|---|
| Server / database | `DESKTOP-R6S9IU6` / `PartyPlotBooking` (full SQL Server, not LocalDB) |
| Collation | `SQL_Latin1_General_CP1_CI_AS`: **case-insensitive** comparisons, sorting and unique checks |
| Backup | Taken 03 Dec 2026 01:30 IST, `COPY_ONLY, CHECKSUM` (626 pages) |
| Tables | `AdminUsers` (1 row), `Customers` (2), `Bookings` (2), `__EFMigrationsHistory` (1) |
| Stored procedures, views, functions, triggers | **None.** The code also runs no raw SQL. All business logic is in the C# services (§5). |
| Orphan bookings | 0 |
| Duplicate customer emails (ignoring case) | 0 |
| Booking statuses in use | Cancelled 1, Confirmed 1 |
| Identity gaps | Yes: a booking refers to customer **Id 4** while only 2 customers exist. IDs must be copied as they are, never renumbered. |

### 1.1 Schema version mismatch (important)

`__EFMigrationsHistory` contains only `20261201135252_InitialCreate`. The second migration, `MultiDayEvents`, was **never applied** to this database:

| | Live database | Current code (GitHub `main`) |
|---|---|---|
| Booking time | `BookingDate date` + `StartTime time` + `EndTime time` | `StartDateTime datetime2` + `EndDateTime datetime2` |
| Time check | `CK_Bookings_Time`: `EndTime > StartTime` | `EndDateTime > StartDateTime` |
| Date index | `IX_Bookings_BookingDate_Status` | `IX_Bookings_StartDateTime_EndDateTime_Status` |

Consequences:
- The migration tool must read **the old shape** (and also the new one, in case another copy of the database was upgraded). It detects which columns exist.
- Old rows convert exactly as EF's `MultiDayEvents` migration would have done: `StartDateTime = BookingDate + StartTime`, `EndDateTime = BookingDate + EndTime`. The old check constraint guarantees `EndTime > StartTime`, so every converted booking satisfies the new rule.
- The MongoDB version is built on the **current code** (multi-day events).

### 1.2 Tables, columns and constraints

**AdminUsers**: PK `Id int IDENTITY`; `FullName nvarchar(100)`, `Username nvarchar(50)` (unique), `Email nvarchar(100)` (unique), `PasswordHash nvarchar(500)`, `IsActive bit`, `CreatedDate datetime2` (default `getdate()`), `LastLoginDate datetime2 NULL`.

**Customers**: PK `Id int IDENTITY`; `CustomerName nvarchar(100)` (indexed), `MobileNumber nvarchar(15)` (unique), `Email nvarchar(100) NULL`, `Address nvarchar(250) NULL`, `City nvarchar(50) NULL`, `CreatedDate datetime2` (default `getdate()`), `ModifiedDate datetime2 NULL`.

**Bookings**: PK `Id int IDENTITY`; `BookingNumber nvarchar(20)` (unique), `CustomerId int` (FK → Customers, `NO ACTION`, indexed), `EventName nvarchar(100)`, `BookingDate`/`StartTime`/`EndTime` (see 1.1), `TotalAmount`/`AdvanceAmount`/`RemainingAmount decimal(18,2)`, `Status nvarchar(20)` (text: Pending, Confirmed, Completed, Cancelled), `Notes nvarchar(500) NULL`, `CreatedDate datetime2` (default `getdate()`), `ModifiedDate datetime2 NULL`.
Checks: `CK_Bookings_Amounts` (`Total ≥ 0`, `Advance ≥ 0`, `Advance ≤ Total`), `CK_Bookings_Time`.

**Relationship:** Customer 1 → N Bookings. A customer with bookings cannot be deleted (FK `NO ACTION` + a check in `CustomerService.DeleteAsync`). AdminUsers is independent.

---

## 2. Design decisions

### D1. Three collections, bookings not embedded in customers
Collections: `adminUsers`, `customers`, `bookings`, plus the support collections `counters` and `locks` (D5, D7).

**Why not embed bookings inside each customer?** The app mostly reads bookings **across all customers by date**: overlap checks, calendar, dashboard, reports and the booking list. With embedding, every one of those becomes an `$unwind` over all customers, a customer document grows without limit, and bookings could not be paged or indexed by date. Bookings also have their own lifecycle (edit, cancel, complete) and their own URL (`/bookings/5`).

**Why not copy the whole customer into each booking?** Customers are edited independently. Copies would go stale or need multi-document updates.

**Decision:** `bookings.customerId` **references** `customers._id`, exactly as the foreign key does today.

### D2. Joins: `$lookup` on the indexed `_id`, no duplicated customer data
Screens that show a booking with its customer use `$lookup` from `bookings.customerId` to `customers._id`. That lookup always uses the `_id` index, and a party plot has at most a few thousand bookings, so it stays cheap.

Searches that filter **bookings by customer name or mobile** (booking list, reports) run in two steps. First, find matching customer ids in `customers`. Then query bookings with `customerId ∈ ids OR bookingNumber/eventName matches`. This needs no duplicated name or mobile, and therefore no code to keep copies up to date.

*Revisit only if* bookings reach the hundreds of thousands. At that point, store a `customer: { name, mobile }` snapshot on each booking.

### D3. Keep the integer IDs
`_id` stays the same **int** as the SQL `Id` (`AdminUsers 1 → { _id: 1 }`).
- Every API route uses `{id:int}`, every DTO uses `int Id`, and the React app builds URLs such as `/bookings/5`. With int `_id`, **the API and the React app need no changes**, and existing bookmarks keep working.
- New IDs come from `counters` (D5), so **no ObjectIds** are used.

### D4. Dates and times stored as the same wall-clock value
SQL stores local IST time with no time zone (`DateTime.Now`, `datetime2`). MongoDB always stores UTC, and by default the C# driver would convert local times, shifting every booking by 5 h 30 m.

**Decision:** a custom serializer stores each `DateTime` **as the same clock reading** (10:00 stays 10:00) and reads it back unchanged. Day boundaries, "today" and the calendar then behave exactly as they do with SQL Server. Stored values are wall-clock IST.

Hosting note (not new, but relevant): the app uses `DateTime.Now` / `DateTime.Today`, so the server's time zone must be IST. On Azure App Service, set `WEBSITE_TIME_ZONE = India Standard Time` (Windows) or `TZ = Asia/Kolkata` (Linux).

### D5. Counters for IDs and booking numbers
`counters` documents are incremented atomically with `findOneAndUpdate({ _id }, { $inc: { seq: 1 } }, upsert)`:
- `{ _id: "customers", seq }`, `{ _id: "bookings", seq }`, `{ _id: "adminUsers", seq }`. Each is initialised to **MAX(Id)** from SQL Server, not the row count, so the gaps (customer 4) are respected and old IDs are never reused, matching SQL `IDENTITY`.
- `{ _id: "bookingNumber:2026", seq }`, one per year, initialised from the highest existing `PPB-yyyy-NNNN`. This replaces "find the highest number and add 1", which can produce duplicates without SQL's row locks. The unique index on `bookingNumber` stays as the last line of defence.

### D6. Money as Decimal128
`decimal(18,2)` → BSON **Decimal128** (`[BsonRepresentation(BsonType.Decimal128)]`). Using `double` would introduce rounding errors in totals and reports. Sums run as `$sum` on Decimal128 in aggregations, which is exact.

### D7. No double bookings: transaction + plot lock
Today `BookingService.SaveAsync` checks availability and saves inside one **Serializable** SQL transaction. SQL Server locks the range it read, so two admins saving overlapping bookings at the same moment cannot both succeed. MongoDB has no range locks, so a transaction alone would **not** prevent this.

**Decision:** every booking create or edit runs in a MongoDB transaction that **first writes to one shared document**, `locks: { _id: "plot" }` (`$inc: { v: 1 }`). Two simultaneous saves both write that document, MongoDB detects the write conflict, and one transaction is retried automatically (`WithTransactionAsync`). The retry repeats the availability check, now sees the first booking, and returns the same "Not available: already booked…" message as today. Booking writes are infrequent, so serialising them costs nothing noticeable.
Requirement: MongoDB must run as a replica set. Atlas (including the free M0 tier) does.

### D8. Customer delete guard (replaces the FK)
The FK's `NO ACTION` becomes application logic, protected the same way as D7. Deleting a customer runs in a transaction that counts their bookings and deletes the customer only if there are none. Saving a booking increments `customers.rowVersion` on its customer inside the booking transaction. A delete and a new booking for the same customer therefore conflict, and one is retried, so a booking can never be left pointing at a deleted customer.

### D9. Case-insensitive behaviour preserved
SQL Server uses the `CI` (case-insensitive) collation, so `"Admin"` and `"admin"` count as the same username, and searches ignore case.
- `adminUsers`, `customers` and `bookings` are created with the **default collation `{ locale: "en", strength: 2 }`**, which is case-insensitive. This is the MongoDB equivalent of SQL Server's database collation. Every equality match, sort and index on these collections then behaves like `CI_AS` automatically. No query can forget it, and indexes inherit it.
- So the **unique indexes** (username, email, mobile number, booking number) reject values that differ only in case, as SQL does today. **Login** matches regardless of case, and **name sorting** gives the same A–Z order as SQL.
- **"Contains" searches** (`LIKE '%x%'` today) become case-insensitive regexes, with user input escaped (`Regex.Escape`) so typed characters such as `+` or `(` are taken literally. Like `LIKE '%x%'`, these can't use an index. At this data size that doesn't matter.

### D10. Constraints become a collection validator
Each collection gets a `$jsonSchema` validator (`validationAction: "error"`) that mirrors SQL: required fields, BSON types, `maxLength` equal to the `nvarchar` lengths, and `status ∈ {Pending, Confirmed, Completed, Cancelled}`. The two check constraints are kept with `$expr`:
- `endDateTime > startDateTime`
- `totalAmount ≥ 0`, `advanceAmount ≥ 0`, `advanceAmount ≤ totalAmount`

The C# services keep all their existing validation and messages. The validator is a safety net, as the check constraints are today.

### D11. Defaults, NULLs and the EF migrations table
- `getdate()` defaults: the services already set `CreatedDate = DateTime.Now`. That stays, and the validator requires the field.
- `NULL` columns: stored as **missing fields**, not `null` (`[BsonIgnoreIfNull]`), and read back as `null` in C#. This saves space, and queries treat a missing field the same as `null`.
- `__EFMigrationsHistory`: **not migrated.** It is replaced by a `meta` document (`{ _id: "schema", version: 1 }`). On start-up the app idempotently creates the collections, validators and indexes, as `MigrateAsync()` does today.

---

## 3. Mapping: SQL Server → MongoDB

Field names become camelCase, the MongoDB convention, through a convention pack. C# property names don't change.

### 3.1 AdminUsers → `adminUsers`
| SQL column | Type, null | MongoDB field | BSON type | Notes |
|---|---|---|---|---|
| Id | int, PK | `_id` | int32 | Same value |
| FullName | nvarchar(100) | `fullName` | string | maxLength 100 |
| Username | nvarchar(50), unique | `username` | string | Unique, case-insensitive |
| Email | nvarchar(100), unique | `email` | string | Unique, case-insensitive |
| PasswordHash | nvarchar(500) | `passwordHash` | string | Copied as is; existing passwords keep working |
| IsActive | bit | `isActive` | bool | |
| CreatedDate | datetime2, default getdate() | `createdDate` | date | Wall-clock (D4) |
| LastLoginDate | datetime2 NULL | `lastLoginDate` | date, optional | Omitted when NULL |

### 3.2 Customers → `customers`
| SQL column | Type, null | MongoDB field | BSON type | Notes |
|---|---|---|---|---|
| Id | int, PK | `_id` | int32 | Same value, gaps kept |
| CustomerName | nvarchar(100), indexed | `customerName` | string | Index with CI collation |
| MobileNumber | nvarchar(15), unique | `mobileNumber` | string | Unique |
| Email | nvarchar(100) NULL | `email` | string, optional | |
| Address | nvarchar(250) NULL | `address` | string, optional | |
| City | nvarchar(50) NULL | `city` | string, optional | |
| CreatedDate | datetime2 | `createdDate` | date | |
| ModifiedDate | datetime2 NULL | `modifiedDate` | date, optional | |
| (new) | | `rowVersion` | int32 | Starts at 0; used only for D8 |

### 3.3 Bookings → `bookings`
| SQL column | Type, null | MongoDB field | BSON type | Notes |
|---|---|---|---|---|
| Id | int, PK | `_id` | int32 | Same value |
| BookingNumber | nvarchar(20), unique | `bookingNumber` | string | Unique |
| CustomerId | int, FK | `customerId` | int32 | Reference to `customers._id` |
| EventName | nvarchar(100) | `eventName` | string | |
| BookingDate + StartTime | date + time | `startDateTime` | date | Combined (§1.1) |
| BookingDate + EndTime | date + time | `endDateTime` | date | Combined (§1.1) |
| TotalAmount | decimal(18,2) | `totalAmount` | decimal128 | |
| AdvanceAmount | decimal(18,2) | `advanceAmount` | decimal128 | |
| RemainingAmount | decimal(18,2) | `remainingAmount` | decimal128 | Copied, then checked = total − advance |
| Status | nvarchar(20) | `status` | string | Same text values |
| Notes | nvarchar(500) NULL | `notes` | string, optional | |
| CreatedDate | datetime2 | `createdDate` | date | |
| ModifiedDate | datetime2 NULL | `modifiedDate` | date, optional | |

### 3.4 Support collections (new)
| Collection | Documents | Purpose |
|---|---|---|
| `counters` | `{ _id: "customers" \| "bookings" \| "adminUsers" \| "bookingNumber:<year>", seq: int }` | ID and booking number generation (D5) |
| `locks` | `{ _id: "plot", v: int }` | Serialises booking saves (D7) |
| `meta` | `{ _id: "schema", version: 1, migratedFrom: "SQL Server PartyPlotBooking", migratedAt: date }` | Replaces `__EFMigrationsHistory` (D11) |

---

## 4. MongoDB collection schemas

### 4.1 Example documents (your real booking 2, after migration)
```json
// customers
{ "_id": 4, "customerName": "…", "mobileNumber": "…", "createdDate": ISODate("…"), "rowVersion": 0 }

// bookings
{
  "_id": 2,
  "bookingNumber": "PPB-2026-0002",
  "customerId": 4,
  "eventName": "Wedding Reception",
  "startDateTime": ISODate("2027-01-10T07:57:00Z"),   // shown as 10 Jan 2027 07:57 AM (wall-clock, D4)
  "endDateTime":   ISODate("2027-01-10T19:57:00Z"),
  "totalAmount":     NumberDecimal("300000.00"),
  "advanceAmount":   NumberDecimal("1000.00"),
  "remainingAmount": NumberDecimal("299000.00"),
  "status": "Confirmed",
  "createdDate": ISODate("2026-12-01T19:57:51.187Z")
}
```

### 4.2 Validators
```js
// adminUsers
{ $jsonSchema: { bsonType: "object",
  required: ["_id","fullName","username","email","passwordHash","isActive","createdDate"],
  properties: {
    _id: { bsonType: "int" },
    fullName: { bsonType: "string", minLength: 1, maxLength: 100 },
    username: { bsonType: "string", minLength: 1, maxLength: 50 },
    email: { bsonType: "string", minLength: 1, maxLength: 100 },
    passwordHash: { bsonType: "string", minLength: 1, maxLength: 500 },
    isActive: { bsonType: "bool" },
    createdDate: { bsonType: "date" },
    lastLoginDate: { bsonType: "date" } } } }

// customers
{ $jsonSchema: { bsonType: "object",
  required: ["_id","customerName","mobileNumber","createdDate","rowVersion"],
  properties: {
    _id: { bsonType: "int" },
    customerName: { bsonType: "string", minLength: 1, maxLength: 100 },
    mobileNumber: { bsonType: "string", minLength: 1, maxLength: 15 },
    email: { bsonType: "string", maxLength: 100 },
    address: { bsonType: "string", maxLength: 250 },
    city: { bsonType: "string", maxLength: 50 },
    createdDate: { bsonType: "date" },
    modifiedDate: { bsonType: "date" },
    rowVersion: { bsonType: "int" } } } }

// bookings
{ $and: [
  { $jsonSchema: { bsonType: "object",
    required: ["_id","bookingNumber","customerId","eventName","startDateTime","endDateTime",
               "totalAmount","advanceAmount","remainingAmount","status","createdDate"],
    properties: {
      _id: { bsonType: "int" },
      bookingNumber: { bsonType: "string", minLength: 1, maxLength: 20 },
      customerId: { bsonType: "int" },
      eventName: { bsonType: "string", minLength: 1, maxLength: 100 },
      startDateTime: { bsonType: "date" },
      endDateTime: { bsonType: "date" },
      totalAmount: { bsonType: "decimal" },
      advanceAmount: { bsonType: "decimal" },
      remainingAmount: { bsonType: "decimal" },
      status: { enum: ["Pending","Confirmed","Completed","Cancelled"] },
      notes: { bsonType: "string", maxLength: 500 },
      createdDate: { bsonType: "date" },
      modifiedDate: { bsonType: "date" } } } },
  // CK_Bookings_Time
  { $expr: { $gt: ["$endDateTime", "$startDateTime"] } },
  // CK_Bookings_Amounts
  { $expr: { $and: [
      { $gte: ["$totalAmount", 0] }, { $gte: ["$advanceAmount", 0] },
      { $lte: ["$advanceAmount", "$totalAmount"] } ] } }
] }
```

### 4.3 Indexes
All indexes inherit the collection's case-insensitive default collation (D9).

| Collection | Index | Options | Replaces | Used by |
|---|---|---|---|---|
| adminUsers | `{ username: 1 }` | unique | IX_AdminUsers_Username | Login |
| adminUsers | `{ email: 1 }` | unique | IX_AdminUsers_Email | Login by email |
| customers | `{ mobileNumber: 1 }` | unique | IX_Customers_MobileNumber | Duplicate-mobile check |
| customers | `{ customerName: 1 }` | | IX_Customers_CustomerName | A–Z list, dropdown |
| bookings | `{ bookingNumber: 1 }` | unique | IX_Bookings_BookingNumber | Uniqueness |
| bookings | `{ customerId: 1, startDateTime: -1 }` | | IX_Bookings_CustomerId | Customer history, delete guard, `$lookup` counts |
| bookings | `{ startDateTime: 1, endDateTime: 1, status: 1 }` | | IX_Bookings_StartDateTime_EndDateTime_Status | Overlap check, calendar, reports, dashboard |
| bookings | `{ createdDate: -1 }` | | (new) | Dashboard "recent bookings" |

---

## 5. Business logic: SQL/LINQ → MongoDB

No stored procedures exist. These are the EF queries in the six services and how each one is rewritten. Messages, rules and API responses stay identical.

| Service, method | Today (EF / SQL) | MongoDB |
|---|---|---|
| `BookingService.SearchAsync` | `Include(Customer)` + `Contains` on 4 fields + date overlap + status, `Skip/Take` | Two-step customer match (D2) → `find` on bookings with `$or` + date overlap + status, sorted `startDateTime: -1`; `countDocuments` + `skip/limit`; `$lookup` customer for the page |
| `GetConflictsAsync` | `Status != Cancelled AND start < end AND newStart < endDateTime` | Same filter with `$ne`/`$lt`/`$gt`, using the date index |
| `GetBookingsInRangeAsync` | Overlap of `[from, to+1)` ordered by cancelled-last, then start | Same filter sorted by start; cancelled moved last with a stable in-memory sort |
| `SaveAsync` | Serializable transaction | Transaction + plot lock (D7) + customer `rowVersion` (D8) |
| `GenerateBookingNumberAsync` | `MAX` + 1 | `counters` `$inc` (D5) |
| `CancelAsync`, `MarkCompletedAsync` | Load, change, save | Load, change, save inside a transaction (a simultaneous edit of the same booking conflicts and is re-run); same note text and 500-character trim |
| `CheckAvailabilityAsync` | Range query + in-memory filtering | Unchanged logic on top of the range query |
| `CustomerService.SearchAsync` | `Contains` + `OrderBy(Name)` + `Bookings.Count` | Aggregation: `$match` (regex) → `$sort` (CI collation) → `$skip/$limit` → `$lookup` bookings count, for this page only |
| `GetWithBookingsAsync` | `Include(Bookings.OrderByDescending)` | `find` customer + `find` bookings by `customerId`, sorted |
| `LookupAsync` | Name + mobile, ordered | `find` with projection, CI collation sort |
| `Create/UpdateAsync` | Duplicate-mobile check + save | Same check (case-insensitive through the default collation); the unique index catches races (duplicate-key error → same message) |
| `DeleteAsync` | Count bookings, then delete (FK backup) | Transaction (D8) |
| `AuthService.AuthenticateAsync` | `IsActive AND (Username = x OR Email = x)` | `find` (case-insensitive through the default collation); `updateOne` for `lastLoginDate` and re-hash |
| `DashboardService.GetAsync` | Counts, sums, `GroupBy(Month)` | `countDocuments` per figure + one `$group` for the Decimal128 sums; monthly chart: `$match` on year range → `$group` by `$month` |
| `CalendarService` | Range query + C# grid | Range query unchanged; grid code untouched |
| `ReportService.BuildAsync` / `ExportAsync` | Range + customer + status filters, C# grouping | Same filters (D2); grouping and Excel export code untouched |
| `DbSeeder` | `MigrateAsync` + first admin | Create collections, validators and indexes idempotently + first admin |
| `PaginatedList.CreateAsync` | `IQueryable` count + page | New overload for `IFindFluent`/aggregation: `countDocuments` + `skip/limit` |

---

## 6. Data migration utility (plan)

A separate console app, `tools/PartyPlotBooking.Migrator` (.NET 8), which leaves the web app untouched.

1. **Read-only source.** Connects with `ApplicationIntent=ReadOnly` and only runs `SELECT`s. SQL Server is never changed.
2. **Pre-flight checks.** Detects the schema version (§1.1), row counts, orphan bookings, duplicate unique values (ignoring case), amount and time rule violations. It stops with a report if anything would break the MongoDB rules.
3. **Target set-up.** Creates collections with validators and indexes **before** loading, so bad data fails loudly instead of slipping in.
4. **Copy in dependency order:** `adminUsers` → `customers` → `bookings`, in **batches** (default 500, keyset paging by `Id`) using `ReplaceOne` with **upsert by `_id`**. Re-running is safe: nothing is duplicated, and an interrupted run continues from where it stopped.
5. **Counters** set from `MAX(Id)` and the highest booking number per year (D5); `meta` document written.
6. **Validation report:** counts per table/collection, a field-by-field comparison of every record, totals of all amount columns, a reference check (every `customerId` exists), and booking-number uniqueness. The result is **PASS/FAIL**.
7. **Logging** to the console and `migration-<timestamp>.log`: each batch, each rejected record with its reason, and a summary.
8. **Modes:** `--dry-run` (checks and report, writes nothing), `--migrate`, `--validate-only`.

---

## 7. Application changes (plan)

- Packages: remove `Microsoft.EntityFrameworkCore.SqlServer` and `.Tools`; add `MongoDB.Driver`.
- `Data/AppDbContext.cs` → `Data/MongoDbContext.cs` (typed collections, serializer and convention registration, D4, D6, D9). `Migrations/` removed (kept in git history).
- `Models/`: BSON attributes only. Property names and types stay the same.
- `Services/`: rewritten as in §5. Public method signatures stay the same, so **controllers, `Api/` DTOs and the React app do not change.**
- `Program.cs` / `appsettings.json`: `ConnectionStrings:MongoDb` and `MongoDb:DatabaseName`. The connection string is set through an environment variable or user secrets and is never committed.
- Tests: service tests against a real MongoDB replica set, including a test that two simultaneous overlapping saves produce exactly one booking (D7).

---

## 8. Cut-over and rollback (summary)

1. Back up SQL Server (done) and keep it. SQL Server stays untouched and becomes read-only in practice.
2. Run the migrator with `--dry-run`, review the report, then `--migrate`, then `--validate-only` → PASS.
3. Deploy the MongoDB version of the app; smoke-test login, customers, bookings, calendar and reports.
4. **Rollback:** redeploy the previous SQL version of the app (git tag `pre-mongodb`); its database is unchanged. Bookings made in MongoDB after the cut-over would be listed by a small export script so they can be re-entered.

---

## 9. Open questions for the owner

1. **Code version:** does the app on your PC currently work with this database? The database is on the older schema, so the PC may be running an older copy of the code than GitHub. The migration targets **GitHub `main`**.
2. **Integer IDs (D3):** assumed **yes**, because the API and React app depend on them.
3. **Time zone (D4):** all bookings are entered in IST. Assumed **yes**.

---

## 10. Implementation notes (added after building and testing)

- **Answers to §9:** the migration targets GitHub `main`; integer ids kept; IST assumed.
- **Equal sort values:** SQL Server returned bookings with the same start time newest-id-first in descending
  lists. Every MongoDB sort now ends with an `_id` tie-breaker (descending lists: newest id first), so lists,
  pages and reports come back in exactly the same order (proven by the API parity check).
- **Millisecond precision:** BSON dates keep milliseconds; `datetime2` keeps 100 ns. Created/modified times
  lose the digits below one millisecond. No business value is affected; the migration tool reports how many
  records this touches and validates at millisecond precision.
- **Raw metadata dates** (`meta.migratedAt`, `meta.createdAt`) are written with the same wall-clock rule as
  all other dates (`MongoMapping.WallClockNow`), so "changed since migration" comparisons work in IST.
- **Validator updates need more than `readWrite`.** The app only changes a collection's validation rules when
  they differ from the expected ones; with the limited `partyplot_app` user it then asks for the migration
  tool's `--schema-only` (admin user). Creating collections, validators and indexes in an empty database
  works with `readWrite` (tested).
- **D7 in practice:** new bookings are also serialised by the shared id counter, but edits are not. The test
  that moves 8 existing bookings into one slot at the same moment double-books without the plot lock
  (6 saved) and saves exactly 1 with it.
- **Paging** keeps SQL's behaviour of clamping the page number to the last page.

