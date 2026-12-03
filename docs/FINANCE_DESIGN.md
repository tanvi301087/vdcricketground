# Payments, Expenses, Ledger & Financial Reports: Design

Status: **Implemented** (all six steps) in the Vercel Node API (`ClientApp/api/`) and the React app. Existing data
and features keep working. Verified with the browser suite (85 tests, 12 of them new for finance), 18 end-to-end
API checks for the money rules (including simultaneous payments), and an upgrade test on old-style data.

---

## 1. What exists today (analysis)

| Item | Today |
|---|---|
| Live app | React on Vercel + Node.js API (`ClientApp/api/`) + MongoDB Atlas. The .NET API in the repo is no longer what runs. |
| Collections | `adminUsers`, `customers`, `bookings` (+ `counters`, `locks`, `meta`, `appSecrets`) |
| Money on a booking | `totalAmount`, `advanceAmount`, `remainingAmount` (Decimal128), `remainingAmount = total − advance`. Payment status is derived: Unpaid / Partially Paid / Fully Paid. |
| Payments | **Only one number** (the advance) per booking. No payment history, date, mode or receiver. |
| Expenses / ledger | None |
| Reports | 6 booking reports (daily, monthly, date-wise, customer-wise, status, payment) with Excel export and print |
| Users | One admin login; its username is available on every request (used below for "created by") |
| Concurrency | Booking saves run in MongoDB transactions behind a shared lock (no double bookings) |

---

## 2. New and changed collections

```
customers 1 ──< bookings 1 ──< payments          (every amount received or refunded)
                                    │
expenseCategories 1 ──< financeEntries           (expenses and other income)
                                    │
                  ledger  = payments ∪ financeEntries   (calculated, never stored twice)
auditLog  ← every create / edit / delete of a payment, booking amount or finance entry
```

### 2.1 `bookings`: existing, three fields added

| Field | Type | Notes |
|---|---|---|
| `groundType` | string, **required**: `FullGround`, `SmallGround`, `Both` | New. Shown as "Full Ground / Small Ground / Both". |
| `advanceAmount` | Decimal128 | **Kept**, now means *total received so far* = sum of this booking's active payments. Updated automatically in the same transaction as every payment change. (Kept under the same name so existing reports, dashboard and data keep working.) |
| `remainingAmount` | Decimal128 | Kept: `total − received`. |
| `paymentStatus` | string: `Unpaid`, `PartiallyPaid`, `Paid` | New, stored for fast filtering; always recalculated with the two fields above. |
| `modifiedBy` | string | New: admin who last changed the booking. |

A booking's total can't be lowered below what has already been received.

### 2.2 `payments`: new (one document per collection; never overwritten)

| Field | Type | Notes |
|---|---|---|
| `_id` | int | Same id style as the rest of the app |
| `receiptNumber` | string, unique | `RCP-2026-0001`, per year |
| `bookingId` | int → `bookings._id` | Required |
| `customerId` | int → `customers._id` | Copied from the booking, for the customer-wise ledger |
| `kind` | `Advance` · `Collection` · `Refund` | Advance = taken on the booking form; Collection = from Pending Payments; Refund = money returned (counts as a debit) |
| `paymentDate` | date | Required |
| `amount` | Decimal128, > 0 | |
| `paymentMode` | `Cash` · `Online` · `BankTransfer` · `Other` | |
| `referenceNumber` | string, optional | UPI / cheque / transfer number |
| `receivedBy` | string, **required** | "Payment Received By" (for refunds: "Paid out by") |
| `notes` | string, optional | |
| `requestId` | string, unique | Sent by the browser with each submit, so a double-click or retry can never create a second payment |
| `isVoided`, `voidedReason`, `voidedAt`, `voidedBy` | | **Delete = void**: the record stays for history, but stops counting |
| `createdDate`, `createdBy`, `modifiedDate`, `modifiedBy` | | User tracking |

### 2.3 `expenseCategories`: new, managed in the app

| Field | Type | Notes |
|---|---|---|
| `_id` | int | |
| `name` | string, unique (case-insensitive) | Seeded: Electricity Bill, Ground Maintenance, Staff Salary, Cleaning, Equipment Purchase, Repair & Maintenance, Water Bill, Other Expenses, Other Income |
| `defaultType` | `Debit` · `Credit` | Pre-selects the transaction type (Other Income → Credit) |
| `isActive` | bool | A category in use can't be deleted, only deactivated |
| created/modified date + by | | |

### 2.4 `financeEntries`: new (expenses and other income)

| Field | Type | Notes |
|---|---|---|
| `_id` | int | |
| `entryNumber` | string, unique | `EXP-2026-0001` |
| `entryDate` | date | Required |
| `categoryId` | int → `expenseCategories._id` | Required |
| `description` | string | Required |
| `amount` | Decimal128, > 0 | |
| `transactionType` | `Debit` (money out) · `Credit` (money in) | |
| `paymentMode` | `Cash` · `Online` · `BankTransfer` · `Other` | |
| `referenceNumber`, `notes` | optional | |
| `requestId` | unique | Duplicate protection, as for payments |
| `isDeleted`, `deletedReason`, `deletedAt`, `deletedBy` | | Soft delete: history kept |
| created/modified date + by | | |

### 2.5 `auditLog`: new (financial audit trail)

`{ at, by, action: Create | Update | Void | Delete | Restore, entity: Payment | FinanceEntry | Booking | Category, entityId, before, after }`.
Written in the **same transaction** as the change, so the log can never miss or invent a change. Read-only in the app.

### 2.6 Ledger: calculated, not stored

The ledger is built on request from `payments` and `financeEntries` (voided or deleted ones excluded), sorted by date then number:

| Source | Debit | Credit |
|---|---|---|
| Booking payment (Advance, Collection) | | amount |
| Refund | amount | |
| Finance entry, Debit | amount | |
| Finance entry, Credit | | amount |

**Running balance = previous balance + credit − debit.** Opening balance = the same sum for everything before the
"from" date. Because nothing is copied into a separate ledger table, an entry can never appear twice, and editing or
voiding a payment or expense changes the ledger at once.

---

## 3. Money rules (used the same way by every screen and report)

| Figure | Definition |
|---|---|
| Booking revenue | Sum of `totalAmount` of non-cancelled bookings (what customers owe in total; **not cash**) |
| Payments received | Sum of Advance + Collection payments, minus Refunds, by **payment date** (cash basis) |
| Pending payments | Sum of `remainingAmount` of non-cancelled bookings. Never counted as cash. |
| Expenses | Sum of Debit finance entries |
| Other income | Sum of Credit finance entries |
| Net cash flow | (Payments received + Other income) − (Expenses) = Total credits − Total debits |

- Booking revenue is never added to payments received, so nothing is counted twice.
- **Cancelled bookings** leave the pending list and the revenue totals. Money already received stays as income
  **unless** a refund is recorded (decision 3 below).
- Payment status: no payment → **Unpaid**; some → **Partially Paid**; received ≥ total → **Paid** (decision 4).
- All money is exact Decimal128 / whole paise; no floating-point totals.
- Every payment, its booking summary update and the audit entry are saved in **one transaction**, behind a lock on
  that booking. Two people collecting on the same booking at the same moment can't take more than the balance.

---

## 4. Screens

| Area | What changes / is added |
|---|---|
| Booking form | **Ground Type** (required dropdown). On a **new** booking, the advance section adds Payment Received By (required when an advance is entered), Payment Date, Mode and Reference: saving creates the first payment record. On **edit**, "Received so far" is shown read-only; money is added through Receive Payment. |
| Booking details | Ground type; payment history table (receipt no., date, amount, mode, reference, received by), with Receive Payment, Record Refund, Void payment |
| Booking list | Ground type column + filter; payment status filter |
| **Pending Payments** (new menu) | Bookings with a balance: customer, booking no., booking date, event date, total, received, pending, status; search/filter; **Receive Payment** dialog (partial or full) |
| **Expenses** (new menu) | Table with search, date range, category, Debit/Credit and payment-mode filters, totals (debit, credit, net); add / edit / view / delete; **Categories** tab to add, rename, deactivate |
| **Ledger** (new menu) | Date range, category, type filters; opening balance, rows with running balance, totals, closing balance; **Customer ledger** and **Booking ledger** views |
| **Reports** | Existing 6 + Expense (date-wise, category-wise), Booking Payment (receiver-wise, date-wise collection, ground-wise), Pending Payment, Profit & Loss. All with filters, **Excel**, **PDF** and **Print** |
| Dashboard | New cards: Total Bookings, Booking Revenue, Payments Received, Pending Payments, Expenses, Other Income, Net Cash Flow. New charts: monthly income vs expenses, category-wise expenses, collection trend, pending vs paid |

Tables use the app's existing React table style (search, filters, sorting, paging), not jQuery DataTables, to keep
one consistent UI. They work on phones and tablets.

---

## 5. Existing data (run once, automatically)

- Each existing booking with an advance > 0 gets **one payment record** (`kind: Advance`, date = booking created date,
  mode Other, received by "Not recorded", notes "Recorded before payment tracking"). Totals stay exactly the same.
- Each existing booking gets a ground type (decision 2).
- `paymentStatus` is filled in for every booking.
- The upgrade is idempotent (safe to run again) and recorded in `meta`.

---

## 6. Build order (each step delivered and testable on its own)

1. **Data model + booking form**: ground type, payment records, "Payment Received By", upgrade of existing data, booking details payment history.
2. **Pending Payments** + Receive Payment / Refund / Void.
3. **Expenses** + categories.
4. **Ledger** (general, customer-wise, booking-wise).
5. **Financial reports** + Excel / PDF / Print.
6. **Dashboard** cards and charts.

---

## 7. Decisions (agreed)

1. **Backend:** the live Vercel/Node API only. The .NET API in the repo does not have these features.
2. **Existing bookings' ground type:** set to *Full Ground* by the one-time upgrade.
3. **Cancelled booking with money received:** the money stays as income; the Cancel dialog can record an optional refund (a debit).
4. **Payment status names:** *Unpaid / Partially Paid / Paid*.

## 8. Where to find it in the app

| Menu | What it does |
|---|---|
| Bookings → New / Edit | Ground Type (required). With an advance: Payment Received By, date, mode, reference. On edit the received amount is read-only; total can't go below it. |
| Booking details | Total / Received / Pending, payment status, payment history (edit / void with reason), Receive Payment, Record Refund, booking ledger link. |
| Pending Payments | Open balances with filters and totals; Receive Payment (partial or full). |
| Expenses | Entries (Debit / Credit, category, mode, reference, notes) with filters, totals, view with history, delete with reason, restore; Categories tab. |
| Ledger | Running balance with opening / closing balance; filters; per customer (`?customerId=`) or booking (`?bookingId=`); Excel, PDF, Print. |
| Financial Reports | Expenses, Booking Payments (receiver-wise, date-wise, ground-wise), Pending Payments, Profit & Loss; Excel, PDF, Print. |
| Dashboard | Finance cards + income vs expenses, expenses by category, 30-day collections, payment status charts. |
| Reports | Ground filter; Ground and Received By columns (screen and Excel). |
