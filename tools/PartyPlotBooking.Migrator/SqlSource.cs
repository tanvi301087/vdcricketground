using Microsoft.Data.SqlClient;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Migrator;

/// <summary>Which shape the Bookings table has (see docs/MONGODB_MIGRATION_DESIGN.md §1.1).</summary>
public enum BookingSchema
{
    /// <summary>InitialCreate only: BookingDate + StartTime + EndTime.</summary>
    DateAndTimes,
    /// <summary>After the MultiDayEvents migration: StartDateTime + EndDateTime.</summary>
    StartEndDateTime
}

/// <summary>
/// Reads the SQL Server database. Only SELECT statements are sent, over a connection opened with
/// ApplicationIntent=ReadOnly, so the source database is never changed.
/// </summary>
public sealed class SqlSource
{
    private readonly string _connectionString;

    public SqlSource(string connectionString)
    {
        var builder = new SqlConnectionStringBuilder(connectionString) { ApplicationIntent = ApplicationIntent.ReadOnly };
        _connectionString = builder.ConnectionString;
        Server = builder.DataSource;
        Database = builder.InitialCatalog;
    }

    public string Server { get; }
    public string Database { get; }
    public BookingSchema Schema { get; private set; }

    private async Task<SqlConnection> OpenAsync()
    {
        var connection = new SqlConnection(_connectionString);
        await connection.OpenAsync();
        return connection;
    }

    /// <summary>Checks the tables exist and detects the Bookings shape.</summary>
    public async Task DetectSchemaAsync()
    {
        var columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        await using var connection = await OpenAsync();
        await using var cmd = new SqlCommand(
            "SELECT TABLE_NAME + '.' + COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME IN ('AdminUsers','Customers','Bookings')",
            connection);
        await using (var reader = await cmd.ExecuteReaderAsync())
            while (await reader.ReadAsync()) columns.Add(reader.GetString(0));

        foreach (var table in new[] { "AdminUsers", "Customers", "Bookings" })
            if (!columns.Contains(table + ".Id"))
                throw new InvalidOperationException($"Table {table} was not found in database '{Database}'.");

        if (columns.Contains("Bookings.StartDateTime") && columns.Contains("Bookings.EndDateTime"))
            Schema = BookingSchema.StartEndDateTime;
        else if (columns.Contains("Bookings.BookingDate") && columns.Contains("Bookings.StartTime") && columns.Contains("Bookings.EndTime"))
            Schema = BookingSchema.DateAndTimes;
        else
            throw new InvalidOperationException("The Bookings table has neither StartDateTime/EndDateTime nor BookingDate/StartTime/EndTime.");
    }

    /// <summary>Runs a query that returns one value (used by the pre-flight checks).</summary>
    public async Task<T?> ScalarAsync<T>(string sql)
    {
        await using var connection = await OpenAsync();
        await using var cmd = new SqlCommand(sql, connection);
        var value = await cmd.ExecuteScalarAsync();
        return value == null || value is DBNull ? default : (T)Convert.ChangeType(value, typeof(T));
    }

    /// <summary>Runs a query and returns each row's columns as strings (used for check reports).</summary>
    public async Task<List<string[]>> RowsAsync(string sql)
    {
        var rows = new List<string[]>();
        await using var connection = await OpenAsync();
        await using var cmd = new SqlCommand(sql, connection);
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            var row = new string[reader.FieldCount];
            for (var i = 0; i < row.Length; i++) row[i] = reader.IsDBNull(i) ? "NULL" : Convert.ToString(reader.GetValue(i))!;
            rows.Add(row);
        }
        return rows;
    }

    /// <summary>The highest id ever issued: MAX(Id), or the identity's last value if newer rows were deleted.</summary>
    public async Task<int> LastIdAsync(string table)
    {
        // Works on every SQL Server version (no GREATEST, which needs 2022).
        var max = await ScalarAsync<int>($"SELECT ISNULL(MAX(Id), 0) FROM {table}");
        var last = await ScalarAsync<int>(
            $"SELECT ISNULL(CAST(last_value AS int), 0) FROM sys.identity_columns WHERE object_id = OBJECT_ID('{table}') AND name = 'Id'");
        return Math.Max(max, last);
    }

    // ---------------- Batched reads (keyset paging by Id: stable and fast for any table size) ----------------

    public IAsyncEnumerable<List<AdminUser>> AdminUsersAsync(int batchSize) => ReadBatchesAsync(
        "Id, FullName, Username, Email, PasswordHash, IsActive, CreatedDate, LastLoginDate", "AdminUsers", batchSize,
        r => new AdminUser
        {
            Id = r.GetInt32(0),
            FullName = r.GetString(1),
            Username = r.GetString(2),
            Email = r.GetString(3),
            PasswordHash = r.GetString(4),
            IsActive = r.GetBoolean(5),
            CreatedDate = r.GetDateTime(6),
            LastLoginDate = r.IsDBNull(7) ? null : r.GetDateTime(7)
        });

    public IAsyncEnumerable<List<Customer>> CustomersAsync(int batchSize) => ReadBatchesAsync(
        "Id, CustomerName, MobileNumber, Email, Address, City, CreatedDate, ModifiedDate", "Customers", batchSize,
        r => new Customer
        {
            Id = r.GetInt32(0),
            CustomerName = r.GetString(1),
            MobileNumber = r.GetString(2),
            Email = r.IsDBNull(3) ? null : r.GetString(3),
            Address = r.IsDBNull(4) ? null : r.GetString(4),
            City = r.IsDBNull(5) ? null : r.GetString(5),
            CreatedDate = r.GetDateTime(6),
            ModifiedDate = r.IsDBNull(7) ? null : r.GetDateTime(7),
            RowVersion = 0
        });

    public IAsyncEnumerable<List<Booking>> BookingsAsync(int batchSize)
    {
        var times = Schema == BookingSchema.StartEndDateTime
            ? "StartDateTime, EndDateTime, CAST(NULL AS time) AS Unused"
            : "BookingDate, StartTime, EndTime";
        return ReadBatchesAsync(
            "Id, BookingNumber, CustomerId, EventName, " + times +
            ", TotalAmount, AdvanceAmount, RemainingAmount, Status, Notes, CreatedDate, ModifiedDate", "Bookings", batchSize,
            r =>
            {
                DateTime start, end;
                if (Schema == BookingSchema.StartEndDateTime)
                {
                    start = r.GetDateTime(4);
                    end = r.GetDateTime(5);
                }
                else
                {
                    // Same conversion as EF's MultiDayEvents migration: date + time of day.
                    var date = r.GetDateTime(4).Date;
                    start = date + r.GetTimeSpan(5);
                    end = date + r.GetTimeSpan(6);
                }

                var statusText = r.GetString(10);
                if (!Enum.TryParse<BookingStatus>(statusText, ignoreCase: false, out var status) || !Enum.IsDefined(status))
                    throw new InvalidDataException($"Booking {r.GetInt32(0)} has an unknown status '{statusText}'.");

                return new Booking
                {
                    Id = r.GetInt32(0),
                    BookingNumber = r.GetString(1),
                    CustomerId = r.GetInt32(2),
                    EventName = r.GetString(3),
                    StartDateTime = start,
                    EndDateTime = end,
                    TotalAmount = r.GetDecimal(7),
                    AdvanceAmount = r.GetDecimal(8),
                    RemainingAmount = r.GetDecimal(9),
                    Status = status,
                    Notes = r.IsDBNull(11) ? null : r.GetString(11),
                    CreatedDate = r.GetDateTime(12),
                    ModifiedDate = r.IsDBNull(13) ? null : r.GetDateTime(13)
                };
            });
    }

    private async IAsyncEnumerable<List<T>> ReadBatchesAsync<T>(string columns, string table, int batchSize, Func<SqlDataReader, T> map)
    {
        var lastId = int.MinValue;
        await using var connection = await OpenAsync();
        while (true)
        {
            var batch = new List<T>(batchSize);
            await using (var cmd = new SqlCommand($"SELECT TOP (@n) {columns} FROM {table} WHERE Id > @last ORDER BY Id", connection))
            {
                cmd.Parameters.AddWithValue("@n", batchSize);
                cmd.Parameters.AddWithValue("@last", lastId);
                await using var reader = await cmd.ExecuteReaderAsync();
                while (await reader.ReadAsync())
                {
                    batch.Add(map(reader));
                    lastId = reader.GetInt32(0);
                }
            }
            if (batch.Count == 0) yield break;
            yield return batch;
            if (batch.Count < batchSize) yield break;
        }
    }
}
