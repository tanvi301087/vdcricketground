# MongoDB migration: test results

Run on 2–3 December 2026 against MongoDB 8.0 (single-node replica set, as on Atlas) and SQL Server 2022.
All suites were also run with the server and browser clock set to **India Standard Time** (`TZ=Asia/Kolkata`),
during the hour when the IST date (3 Dec) differed from the UTC date (2 Dec).

## Test data

| Database | Contents |
|---|---|
| Copy of the live database | Same schema as production (only `InitialCreate` applied: `BookingDate`/`StartTime`/`EndTime`), the same 1 admin, customers **1 and 4** (2 and 3 deleted), the same 2 bookings with the same times, amounts, statuses and notes |
| End-to-end database | Created by the browser suite through the SQL Server version of the app (4 customers, 9 bookings, every status, multi-day and cancelled bookings) |
| Large database | 1,200 customers (ids with gaps), 2,600 bookings over 2025–2033, all four statuses, multi-day events, 129 overlapping active pairs, NULL optional fields, 500-character notes, Gujarati names, names with `+ ( ) [ ]`, 7-digit fractional seconds |

## Results

| Check | Result |
|---|---|
| Browser end-to-end suite (73 checks): SQL Server version, empty database | 73 / 73 passed (baseline) |
| Browser end-to-end suite: **MongoDB version**, empty database | **73 / 73 passed** |
| Same, MongoDB version, app + browser in IST | **73 / 73 passed** (SQL Server version in IST: 73 / 73) |
| Same, MongoDB version as the limited `readWrite` user with authentication on, empty database | **73 / 73 passed** |
| Migration of the copy of the live database | **PASS**: 1 + 2 + 2 records identical, sums equal, counters continue after id 4 |
| Migration run a second time | **PASS**: 0 inserted, 5 replaced, still 5 documents (no duplicates) |
| Migration of the end-to-end database | **PASS**: 1 + 4 + 9 records identical |
| Migration of the large database | **PASS**: 1 + 1,200 + 2,600 records identical in about 1 s; totals ₹49,04,89,181.00 / ₹9,80,97,836.20 / ₹39,23,91,344.80 equal; the 129 overlaps reported as warnings |
| SQL Server unchanged by the migration | **Identical** row counts, `CHECKSUM_AGG` of every table, column list and migration history before and after |
| API parity, end-to-end data: SQL Server version vs MongoDB version on the migrated copy (`tools/api-parity`) | **97 / 97 responses identical** (UTC and IST) |
| API parity, large data | **4,819 / 4,819 responses identical** (UTC and IST): every customer and booking page and detail, searches (case, `+`, `(`, Gujarati), status and date filters, availability checks, dashboard for every year, calendar months and years, every report type with customer/status filters |
| .NET service tests (`tests/PartyPlotBooking.Tests`) | **14 / 14 passed** (UTC and IST) |
| App with the limited `readWrite` user on migrated data | Starts, login works with the migrated password hash, data correct |
| Passwords in migration logs | none |

The only difference the parity check found is expected and documented: MongoDB stores dates to the
millisecond, so `CreatedDate`/`ModifiedDate` values like `11.7921721` seconds read back as `11.792`.

## Concurrency (design D7, D8)

| Test | With the protection | Without it (temporarily removed to prove the test works) |
|---|---|---|
| 12 admins create overlapping bookings for 12 different customers at the same moment | exactly 1 saved, 11 get "Not available" | (creates are also serialised by the shared id counter) |
| 8 admins move 8 existing bookings into the same slot at the same moment | **exactly 1 saved** | **6 saved: double booking** |
| Customer deleted while a booking is being saved for them (15 rounds) | never a booking without its customer | — |
| Same mobile number saved twice at the same moment | 1 saved, the other gets "This mobile number is already registered…" | — |

## Other service tests

Back-to-back bookings allowed; cancelled bookings free the slot and get the dated note; cancelled bookings
can't be edited; customers with bookings can't be deleted; login ignores case of username and email;
usernames differing only in case are rejected; search ignores case and treats `+ ( [ .` literally;
times stored as the clock reading (10:00 stays 10:00) and money as `Decimal128`; new ids continue after
migrated ids with gaps; the database rejects advance > total and end ≤ start even without the app's checks;
schema set-up is safe to run repeatedly.

## Rollback helper

`tools/rollback/changes-since-migration.js` lists nothing right after a migration, and after simulated
changes lists the new customer and the changed booking with the times as entered.
