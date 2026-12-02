using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Data;

/// <summary>Settings from configuration: ConnectionStrings:MongoDb and MongoDb:DatabaseName.</summary>
public sealed class MongoDbSettings
{
    public string ConnectionString { get; set; } = string.Empty;
    public string DatabaseName { get; set; } = "PartyPlotBooking";
}

/// <summary>A sequence document in the "counters" collection (decision D5).</summary>
public sealed class Counter
{
    [BsonId] public string Id { get; set; } = string.Empty;
    public int Seq { get; set; }
}

/// <summary>
/// The MongoDB database and its collections (replaces the EF Core AppDbContext).
/// Registered as a singleton: MongoClient is thread-safe and pools its connections.
/// </summary>
public sealed class MongoDbContext
{
    public const string AdminUsersName = "adminUsers";
    public const string CustomersName = "customers";
    public const string BookingsName = "bookings";
    public const string CountersName = "counters";
    public const string LocksName = "locks";
    public const string MetaName = "meta";

    /// <summary>Case-insensitive comparison and sorting, like SQL Server's *_CI_AS collation (decision D9).</summary>
    public static readonly Collation CaseInsensitive = new("en", strength: CollationStrength.Secondary);

    public MongoDbContext(MongoDbSettings settings) : this(new MongoClient(settings.ConnectionString), settings.DatabaseName) { }

    public MongoDbContext(IMongoClient client, string databaseName)
    {
        MongoMapping.Register();
        Client = client;
        Database = client.GetDatabase(databaseName);
    }

    public IMongoClient Client { get; }
    public IMongoDatabase Database { get; }

    public IMongoCollection<AdminUser> AdminUsers => Database.GetCollection<AdminUser>(AdminUsersName);
    public IMongoCollection<Customer> Customers => Database.GetCollection<Customer>(CustomersName);
    public IMongoCollection<Booking> Bookings => Database.GetCollection<Booking>(BookingsName);
    public IMongoCollection<Counter> Counters => Database.GetCollection<Counter>(CountersName);
    public IMongoCollection<BsonDocument> Locks => Database.GetCollection<BsonDocument>(LocksName);
    public IMongoCollection<BsonDocument> Meta => Database.GetCollection<BsonDocument>(MetaName);

    /// <summary>
    /// Next whole-number id for a collection (replaces SQL IDENTITY). Starts after the highest existing id,
    /// so migrated ids and their gaps are never reused. Pass the session when called inside a transaction.
    /// </summary>
    public async Task<int> NextIdAsync<T>(IMongoCollection<T> collection, IClientSessionHandle? session = null)
    {
        var name = collection.CollectionNamespace.CollectionName;
        await EnsureCounterAsync(name, async () =>
        {
            var top = await Find(collection.Database.GetCollection<BsonDocument>(name), session, FilterDefinition<BsonDocument>.Empty)
                .Sort(Builders<BsonDocument>.Sort.Descending("_id")).Limit(1).FirstOrDefaultAsync();
            return top == null ? 0 : top["_id"].ToInt32();
        }, session);
        return await IncrementAsync(name, session);
    }

    /// <summary>Next booking number for the year, e.g. PPB-2026-0007 (replaces "highest number + 1").</summary>
    public async Task<string> NextBookingNumberAsync(int year, IClientSessionHandle? session = null)
    {
        var prefix = $"PPB-{year}-";
        var name = "bookingNumber:" + year;
        await EnsureCounterAsync(name, async () =>
        {
            var last = await Find(Bookings, session, Builders<Booking>.Filter.Regex(b => b.BookingNumber, new BsonRegularExpression("^" + prefix)))
                .SortByDescending(b => b.BookingNumber).Limit(1).FirstOrDefaultAsync();
            return last != null && int.TryParse(last.BookingNumber[prefix.Length..], out var n) ? n : 0;
        }, session);
        var next = await IncrementAsync(name, session);
        return prefix + next.ToString("D4");
    }

    /// <summary>Creates the counter at the current highest value the first time it is used (e.g. a new year).</summary>
    private async Task EnsureCounterAsync(string name, Func<Task<int>> currentMax, IClientSessionHandle? session)
    {
        var exists = await Find(Counters, session, Builders<Counter>.Filter.Eq(c => c.Id, name)).AnyAsync();
        if (exists) return;
        var max = await currentMax();
        var filter = Builders<Counter>.Filter.Eq(c => c.Id, name);
        var update = Builders<Counter>.Update.Max(c => c.Seq, max);
        var options = new UpdateOptions { IsUpsert = true };
        if (session == null) await Counters.UpdateOneAsync(filter, update, options);
        else await Counters.UpdateOneAsync(session, filter, update, options);
    }

    private async Task<int> IncrementAsync(string name, IClientSessionHandle? session)
    {
        var filter = Builders<Counter>.Filter.Eq(c => c.Id, name);
        var update = Builders<Counter>.Update.Inc(c => c.Seq, 1);
        var options = new FindOneAndUpdateOptions<Counter> { IsUpsert = true, ReturnDocument = ReturnDocument.After };
        var counter = session == null
            ? await Counters.FindOneAndUpdateAsync(filter, update, options)
            : await Counters.FindOneAndUpdateAsync(session, filter, update, options);
        return counter.Seq;
    }

    private static IFindFluent<T, T> Find<T>(IMongoCollection<T> collection, IClientSessionHandle? session, FilterDefinition<T> filter) =>
        session == null ? collection.Find(filter) : collection.Find(session, filter);
}
