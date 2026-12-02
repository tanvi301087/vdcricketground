using System.Text.RegularExpressions;
using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Migrator;

/// <summary>
/// Copies the rows to MongoDB in batches. Every row is written with "replace or insert by _id", so running
/// the migration again never duplicates anything and an interrupted run simply continues.
/// </summary>
public sealed class Copier
{
    private static readonly Regex BookingNumberPattern = new(@"^PPB-(\d{4})-(\d+)$", RegexOptions.CultureInvariant);

    private readonly SqlSource _sql;
    private readonly MongoDbContext _mongo;
    private readonly MigrationLog _log;
    private readonly int _batchSize;
    private readonly Dictionary<int, int> _maxBookingNumberByYear = new();

    public Copier(SqlSource sql, MongoDbContext mongo, MigrationLog log, int batchSize)
    {
        _sql = sql;
        _mongo = mongo;
        _log = log;
        _batchSize = batchSize;
    }

    public async Task CopyAllAsync()
    {
        _log.Section("Copying data (dependency order: admin users → customers → bookings)");
        // Customers before bookings, so every booking's customer already exists in MongoDB.
        await CopyAsync("adminUsers", _sql.AdminUsersAsync(_batchSize), _mongo.AdminUsers, a => a.Id);
        await CopyAsync("customers", _sql.CustomersAsync(_batchSize), _mongo.Customers, c => c.Id);
        await CopyAsync("bookings", WithBookingNumbers(_sql.BookingsAsync(_batchSize)), _mongo.Bookings, b => b.Id);
        await SetCountersAsync();
    }

    private async IAsyncEnumerable<List<Booking>> WithBookingNumbers(IAsyncEnumerable<List<Booking>> batches)
    {
        await foreach (var batch in batches)
        {
            foreach (var b in batch)
            {
                var m = BookingNumberPattern.Match(b.BookingNumber);
                if (!m.Success) continue;
                var year = int.Parse(m.Groups[1].Value);
                var number = int.Parse(m.Groups[2].Value);
                _maxBookingNumberByYear[year] = Math.Max(_maxBookingNumberByYear.GetValueOrDefault(year), number);
            }
            yield return batch;
        }
    }

    private async Task CopyAsync<T>(string name, IAsyncEnumerable<List<T>> batches, IMongoCollection<T> target, Func<T, int> id)
    {
        long read = 0, inserted = 0, replaced = 0, failed = 0;
        var batchNo = 0;
        await foreach (var batch in batches)
        {
            batchNo++;
            read += batch.Count;
            var requests = batch.Select(doc => new ReplaceOneModel<T>(Builders<T>.Filter.Eq("_id", id(doc)), doc) { IsUpsert = true }).ToList();
            try
            {
                var result = await WithRetryAsync(() => target.BulkWriteAsync(requests, new BulkWriteOptions { IsOrdered = false }));
                inserted += result.Upserts.Count;
                replaced += result.MatchedCount;
            }
            catch (MongoBulkWriteException<T> ex)
            {
                // Unordered: the other rows of the batch were still written. Report each rejected row.
                inserted += ex.Result.Upserts.Count;
                replaced += ex.Result.MatchedCount;
                foreach (var error in ex.WriteErrors)
                {
                    failed++;
                    _log.Error($"{name} _id {id(batch[error.Index])} rejected: {Describe(error)}");
                }
            }
            _log.Info($"{name}: batch {batchNo} ({batch.Count} rows) written, {read} read so far");
        }

        var message = $"{name}: {read} read, {inserted} inserted, {replaced} already present (replaced), {failed} rejected";
        if (failed == 0) _log.Ok(message); else _log.Error(message);
    }

    /// <summary>Counters start after the highest id ever issued, so ids (and their gaps) are never reused (design D5).</summary>
    private async Task SetCountersAsync()
    {
        _log.Section("Setting id counters and booking number counters");
        var counters = new Dictionary<string, int>
        {
            [MongoDbContext.AdminUsersName] = await _sql.LastIdAsync("AdminUsers"),
            [MongoDbContext.CustomersName] = await _sql.LastIdAsync("Customers"),
            [MongoDbContext.BookingsName] = await _sql.LastIdAsync("Bookings"),
        };
        foreach (var (year, max) in _maxBookingNumberByYear) counters["bookingNumber:" + year] = max;

        foreach (var (name, value) in counters.OrderBy(c => c.Key))
        {
            // $max: never lowers a counter (safe to re-run, even after the app has created new records).
            await _mongo.Counters.UpdateOneAsync(Builders<Counter>.Filter.Eq(c => c.Id, name),
                Builders<Counter>.Update.Max(c => c.Seq, value), new UpdateOptions { IsUpsert = true });
            _log.Ok($"counter {name} ≥ {value}");
        }
    }

    /// <summary>Records where and when the data came from (replaces __EFMigrationsHistory, design D11).</summary>
    public async Task WriteMetaAsync(Preflight.Counts counts)
    {
        await _mongo.Meta.ReplaceOneAsync(Builders<BsonDocument>.Filter.Eq("_id", "migration"), new BsonDocument
        {
            { "_id", "migration" },
            { "migratedFrom", $"SQL Server {_sql.Server} / {_sql.Database}" },
            { "sourceBookingColumns", _sql.Schema.ToString() },
            { "migratedAt", MongoMapping.WallClockNow() },   // same wall-clock form as createdDate/modifiedDate
            { "sourceRows", new BsonDocument { { "adminUsers", counts.AdminUsers }, { "customers", counts.Customers }, { "bookings", counts.Bookings } } },
            { "tool", "PartyPlotBooking.Migrator" },
        }, new ReplaceOptions { IsUpsert = true });
    }

    private static string Describe(BulkWriteError error) => error.Code switch
    {
        11000 => "duplicate value for a unique field — " + error.Message,
        121 => "breaks a MongoDB validation rule — " + (error.Details?.ToString() ?? error.Message),
        _ => error.Message
    };

    /// <summary>Retries a batch after a network hiccup (the write is idempotent, so retrying is safe).</summary>
    private async Task<BulkWriteResult<T>> WithRetryAsync<T>(Func<Task<BulkWriteResult<T>>> write)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await write();
            }
            catch (Exception ex) when (attempt < 4 && ex is MongoConnectionException or TimeoutException or MongoExecutionTimeoutException)
            {
                _log.Warn($"Connection problem ({ex.GetType().Name}); retrying batch in {attempt * 2}s");
                await Task.Delay(TimeSpan.FromSeconds(attempt * 2));
            }
        }
    }
}
