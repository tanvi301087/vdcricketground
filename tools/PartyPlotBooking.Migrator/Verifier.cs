using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Migrator;

/// <summary>
/// Compares MongoDB with SQL Server: record counts, every field of every record, money totals,
/// customer references and counters. Read-only on both sides.
/// </summary>
public sealed class Verifier
{
    private const int MaxListed = 50;
    private readonly SqlSource _sql;
    private readonly MongoDbContext _mongo;
    private readonly MigrationLog _log;
    private readonly int _batchSize;

    public Verifier(SqlSource sql, MongoDbContext mongo, MigrationLog log, int batchSize)
    {
        _sql = sql;
        _mongo = mongo;
        _log = log;
        _batchSize = batchSize;
    }

    public async Task<bool> RunAsync()
    {
        _log.Section("Validation: SQL Server vs MongoDB");
        var errorsBefore = _log.Errors;

        await CompareAsync("adminUsers", _sql.AdminUsersAsync(_batchSize), _mongo.AdminUsers, a => a.Id, (s, m) => new (string, object?, object?)[]
        {
            ("fullName", s.FullName, m.FullName), ("username", s.Username, m.Username), ("email", s.Email, m.Email),
            ("passwordHash", s.PasswordHash, m.PasswordHash), ("isActive", s.IsActive, m.IsActive),
            ("createdDate", Ms(s.CreatedDate), m.CreatedDate), ("lastLoginDate", Ms(s.LastLoginDate), m.LastLoginDate),
        });
        await CompareAsync("customers", _sql.CustomersAsync(_batchSize), _mongo.Customers, c => c.Id, (s, m) => new (string, object?, object?)[]
        {
            ("customerName", s.CustomerName, m.CustomerName), ("mobileNumber", s.MobileNumber, m.MobileNumber),
            ("email", s.Email, m.Email), ("address", s.Address, m.Address), ("city", s.City, m.City),
            ("createdDate", Ms(s.CreatedDate), m.CreatedDate), ("modifiedDate", Ms(s.ModifiedDate), m.ModifiedDate),
        });
        await CompareAsync("bookings", _sql.BookingsAsync(_batchSize), _mongo.Bookings, b => b.Id, (s, m) => new (string, object?, object?)[]
        {
            ("bookingNumber", s.BookingNumber, m.BookingNumber), ("customerId", s.CustomerId, m.CustomerId),
            ("eventName", s.EventName, m.EventName),
            ("startDateTime", Ms(s.StartDateTime), m.StartDateTime), ("endDateTime", Ms(s.EndDateTime), m.EndDateTime),
            ("totalAmount", s.TotalAmount, m.TotalAmount), ("advanceAmount", s.AdvanceAmount, m.AdvanceAmount),
            ("remainingAmount", s.RemainingAmount, m.RemainingAmount), ("status", s.Status, m.Status), ("notes", s.Notes, m.Notes),
            ("createdDate", Ms(s.CreatedDate), m.CreatedDate), ("modifiedDate", Ms(s.ModifiedDate), m.ModifiedDate),
        });

        await CompareTotalsAsync();
        await CheckReferencesAsync();
        await CheckCountersAsync();

        var passed = _log.Errors == errorsBefore;
        _log.Section(passed ? "RESULT: PASS — MongoDB matches SQL Server" : "RESULT: FAIL — see the errors above");
        return passed;
    }

    /// <summary>MongoDB stores dates to the millisecond; compare at that precision.</summary>
    private static DateTime Ms(DateTime value) => new(value.Ticks - value.Ticks % TimeSpan.TicksPerMillisecond, DateTimeKind.Unspecified);
    private static DateTime? Ms(DateTime? value) => value.HasValue ? Ms(value.Value) : null;

    private async Task CompareAsync<T>(string name, IAsyncEnumerable<List<T>> sqlBatches, IMongoCollection<T> target,
        Func<T, int> id, Func<T, T, (string Field, object? Sql, object? Mongo)[]> fields)
    {
        long compared = 0, missing = 0, different = 0, listed = 0;
        var sqlIds = new HashSet<int>();

        await foreach (var batch in sqlBatches)
        {
            var ids = batch.Select(id).ToList();
            sqlIds.UnionWith(ids);
            var docs = (await target.Find(Builders<T>.Filter.In("_id", ids)).ToListAsync()).ToDictionary(id);
            foreach (var row in batch)
            {
                compared++;
                if (!docs.TryGetValue(id(row), out var doc))
                {
                    missing++;
                    if (listed++ < MaxListed) _log.Error($"{name} _id {id(row)}: missing in MongoDB");
                    continue;
                }
                var diffs = fields(row, doc).Where(f => !Equals(f.Sql, f.Mongo)).ToList();
                if (diffs.Count == 0) continue;
                different++;
                if (listed++ < MaxListed)
                    _log.Error($"{name} _id {id(row)}: " + string.Join("; ", diffs.Select(d => $"{d.Field} SQL={Show(d.Sql)} Mongo={Show(d.Mongo)}")));
            }
        }

        var mongoCount = await target.CountDocumentsAsync(FilterDefinition<T>.Empty);
        var extra = new List<int>();
        if (mongoCount != compared - missing)
        {
            using var cursor = await target.Find(FilterDefinition<T>.Empty).Project(Builders<T>.Projection.Include("_id")).ToCursorAsync();
            await cursor.ForEachAsync(d => { var i = d["_id"].ToInt32(); if (!sqlIds.Contains(i)) extra.Add(i); });
        }

        var summary = $"{name}: SQL {compared} rows, MongoDB {mongoCount} documents; {compared - missing - different} identical, " +
                      $"{different} different, {missing} missing, {extra.Count} extra";
        if (missing == 0 && different == 0 && extra.Count == 0) _log.Ok(summary);
        else
        {
            _log.Error(summary);
            if (extra.Count > 0)
                _log.Error($"{name}: documents in MongoDB that are not in SQL Server (created by the app after migrating?): " +
                           string.Join(", ", extra.Take(MaxListed)));
        }
    }

    private async Task CompareTotalsAsync()
    {
        var sqlTotals = (await _sql.RowsAsync(
            "SELECT CAST(ISNULL(SUM(TotalAmount),0) AS decimal(38,2)), CAST(ISNULL(SUM(AdvanceAmount),0) AS decimal(38,2)), " +
            "CAST(ISNULL(SUM(RemainingAmount),0) AS decimal(38,2)) FROM Bookings"))[0].Select(v => decimal.Parse(v, System.Globalization.CultureInfo.InvariantCulture)).ToArray();

        var mongo = await _mongo.Bookings.Aggregate().Group(new BsonDocument
        {
            { "_id", BsonNull.Value },
            { "t", new BsonDocument("$sum", "$totalAmount") },
            { "a", new BsonDocument("$sum", "$advanceAmount") },
            { "r", new BsonDocument("$sum", "$remainingAmount") },
        }).FirstOrDefaultAsync();
        var mongoTotals = mongo == null ? new decimal[3] : new[] { mongo["t"].ToDecimal(), mongo["a"].ToDecimal(), mongo["r"].ToDecimal() };

        var labels = new[] { "TotalAmount", "AdvanceAmount", "RemainingAmount" };
        for (var i = 0; i < 3; i++)
        {
            var text = $"sum of {labels[i]}: SQL {sqlTotals[i]:N2}, MongoDB {mongoTotals[i]:N2}";
            if (sqlTotals[i] == mongoTotals[i]) _log.Ok(text); else _log.Error(text);
        }
    }

    private async Task CheckReferencesAsync()
    {
        var orphans = await _mongo.Bookings.Aggregate()
            .Lookup(MongoDbContext.CustomersName, "customerId", "_id", "customer")
            .Match(new BsonDocument("customer", new BsonDocument("$size", 0)))
            .Project(new BsonDocument("_id", 1))
            .ToListAsync();
        if (orphans.Count == 0) _log.Ok("Every booking's customerId refers to an existing customer");
        else _log.Error($"Bookings whose customer is missing in MongoDB: {string.Join(", ", orphans.Take(MaxListed).Select(o => o["_id"]))}");
    }

    private async Task CheckCountersAsync()
    {
        foreach (var (counter, table) in new[] { (MongoDbContext.AdminUsersName, "AdminUsers"), (MongoDbContext.CustomersName, "Customers"), (MongoDbContext.BookingsName, "Bookings") })
        {
            var expected = await _sql.LastIdAsync(table);
            var doc = await _mongo.Counters.Find(c => c.Id == counter).FirstOrDefaultAsync();
            var value = doc?.Seq ?? 0;
            if (value >= expected) _log.Ok($"counter {counter} = {value} (highest SQL id {expected}): new records get new ids");
            else _log.Error($"counter {counter} = {value} is below the highest SQL id {expected}: ids could be reused");
        }
    }

    private static string Show(object? value) => value switch
    {
        null => "null",
        DateTime d => d.ToString("yyyy-MM-dd HH:mm:ss.fff"),
        string s => "\"" + (s.Length > 60 ? s[..60] + "…" : s) + "\"",
        _ => value.ToString() ?? ""
    };
}
