namespace PartyPlotBooking.Migrator;

/// <summary>
/// Checks the SQL Server data against the MongoDB rules BEFORE anything is written.
/// Errors stop the migration (the data would be rejected or would break a rule); warnings are reported only.
/// </summary>
public static class Preflight
{
    public sealed record Counts(long AdminUsers, long Customers, long Bookings);

    public static async Task<Counts> RunAsync(SqlSource sql, MigrationLog log)
    {
        log.Section("Pre-flight checks on SQL Server (read-only)");

        var counts = new Counts(
            await sql.ScalarAsync<long>("SELECT COUNT_BIG(*) FROM AdminUsers"),
            await sql.ScalarAsync<long>("SELECT COUNT_BIG(*) FROM Customers"),
            await sql.ScalarAsync<long>("SELECT COUNT_BIG(*) FROM Bookings"));
        log.Info($"Rows: AdminUsers {counts.AdminUsers}, Customers {counts.Customers}, Bookings {counts.Bookings}");
        log.Info(sql.Schema == BookingSchema.DateAndTimes
            ? "Bookings use the original columns BookingDate + StartTime + EndTime (only the InitialCreate migration was applied). " +
              "They are converted to StartDateTime/EndDateTime exactly as the MultiDayEvents migration would."
            : "Bookings use StartDateTime + EndDateTime.");

        var objects = await sql.RowsAsync(
            "SELECT type_desc, name FROM sys.objects WHERE type IN ('P','V','FN','IF','TF','TR') ORDER BY type_desc, name");
        if (objects.Count > 0)
            log.Warn("Database objects found that are not part of the app and are NOT migrated: " +
                     string.Join(", ", objects.Select(o => $"{o[0]} {o[1]}")) + ". Review them before switching over.");
        else
            log.Ok("No stored procedures, views, functions or triggers.");

        var timeRule = sql.Schema == BookingSchema.StartEndDateTime ? "EndDateTime > StartDateTime" : "EndTime > StartTime";
        var period = sql.Schema == BookingSchema.StartEndDateTime
            ? ("StartDateTime", "EndDateTime")
            : ("DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS time), StartTime), CAST(BookingDate AS datetime2))",
               "DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS time), EndTime), CAST(BookingDate AS datetime2))");

        // ---- Blocking checks: the MongoDB validator or a unique index would reject these rows ----
        await Check(sql, log, true, "Bookings whose customer does not exist",
            "SELECT b.Id FROM Bookings b LEFT JOIN Customers c ON c.Id = b.CustomerId WHERE c.Id IS NULL");
        await Check(sql, log, true, "Bookings whose end is not after the start",
            $"SELECT Id FROM Bookings WHERE NOT ({timeRule})");
        await Check(sql, log, true, "Bookings breaking the amount rules (total ≥ 0, advance ≥ 0, advance ≤ total)",
            "SELECT Id FROM Bookings WHERE NOT (TotalAmount >= 0 AND AdvanceAmount >= 0 AND AdvanceAmount <= TotalAmount)");
        await Check(sql, log, true, "Bookings with an unknown status",
            "SELECT Id FROM Bookings WHERE Status COLLATE Latin1_General_BIN2 NOT IN ('Pending','Confirmed','Completed','Cancelled')");
        await Check(sql, log, true, "Empty required text (admin name/username/email/password hash)",
            "SELECT Id FROM AdminUsers WHERE LEN(FullName) = 0 OR LEN(Username) = 0 OR LEN(Email) = 0 OR LEN(PasswordHash) = 0");
        await Check(sql, log, true, "Empty required text (customer name/mobile)",
            "SELECT Id FROM Customers WHERE LEN(CustomerName) = 0 OR LEN(MobileNumber) = 0");
        await Check(sql, log, true, "Empty required text (booking number/event name)",
            "SELECT Id FROM Bookings WHERE LEN(BookingNumber) = 0 OR LEN(EventName) = 0");
        await Check(sql, log, true, "Usernames that are equal when case is ignored",
            "SELECT LOWER(Username) FROM AdminUsers GROUP BY LOWER(Username) HAVING COUNT(*) > 1");
        await Check(sql, log, true, "Admin emails that are equal when case is ignored",
            "SELECT LOWER(Email) FROM AdminUsers GROUP BY LOWER(Email) HAVING COUNT(*) > 1");
        await Check(sql, log, true, "Mobile numbers that are equal when case is ignored",
            "SELECT LOWER(MobileNumber) FROM Customers GROUP BY LOWER(MobileNumber) HAVING COUNT(*) > 1");
        await Check(sql, log, true, "Booking numbers that are equal when case is ignored",
            "SELECT LOWER(BookingNumber) FROM Bookings GROUP BY LOWER(BookingNumber) HAVING COUNT(*) > 1");

        // ---- Warnings: copied as they are, but worth knowing ----
        await Check(sql, log, false, "Bookings where RemainingAmount ≠ TotalAmount − AdvanceAmount (copied unchanged)",
            "SELECT Id FROM Bookings WHERE RemainingAmount <> TotalAmount - AdvanceAmount");
        await Check(sql, log, false, "Active bookings that overlap another active booking (the app blocks new ones; existing ones are copied unchanged)",
            $"""
            WITH p AS (SELECT Id, {period.Item1} AS S, {period.Item2} AS E FROM Bookings WHERE Status <> 'Cancelled')
            SELECT CONCAT(a.Id, ' & ', b.Id) FROM p a JOIN p b ON a.Id < b.Id AND a.S < b.E AND b.S < a.E
            """);

        var subMs = await sql.ScalarAsync<long>(
            "SELECT (SELECT COUNT_BIG(*) FROM Customers WHERE DATEPART(NANOSECOND, CreatedDate) % 1000000 <> 0 OR DATEPART(NANOSECOND, ISNULL(ModifiedDate, '2000-01-01')) % 1000000 <> 0) + " +
            "(SELECT COUNT_BIG(*) FROM Bookings WHERE DATEPART(NANOSECOND, CreatedDate) % 1000000 <> 0 OR DATEPART(NANOSECOND, ISNULL(ModifiedDate, '2000-01-01')) % 1000000 <> 0) + " +
            "(SELECT COUNT_BIG(*) FROM AdminUsers WHERE DATEPART(NANOSECOND, CreatedDate) % 1000000 <> 0 OR DATEPART(NANOSECOND, ISNULL(LastLoginDate, '2000-01-01')) % 1000000 <> 0)");
        if (subMs > 0)
            log.Info($"{subMs} record(s) have Created/Modified times with more than millisecond precision " +
                     "(e.g. 19:57:51.1877036). MongoDB stores dates to the millisecond (19:57:51.187); nothing else changes. " +
                     "Booking start/end times are whole minutes and are not affected.");

        if (log.Errors == 0) log.Ok("Pre-flight passed: every row fits the MongoDB rules.");
        return counts;
    }

    private static async Task Check(SqlSource sql, MigrationLog log, bool blocking, string title, string query)
    {
        var rows = await sql.RowsAsync(query);
        if (rows.Count == 0)
        {
            log.Ok($"{title}: none");
            return;
        }
        var sample = string.Join(", ", rows.Take(20).Select(r => r[0])) + (rows.Count > 20 ? $" … (+{rows.Count - 20} more)" : "");
        if (blocking) log.Error($"{title}: {rows.Count} — {sample}");
        else log.Warn($"{title}: {rows.Count} — {sample}");
    }
}
