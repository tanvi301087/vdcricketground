using System.Text.RegularExpressions;
using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Services;

/// <summary>Small helpers shared by the services (replacements for EF's Include and LIKE '%x%').</summary>
public static class MongoQuery
{
    /// <summary>
    /// Case-insensitive "contains" match, like SQL Server's LIKE '%text%' with a CI collation.
    /// The typed text is escaped, so characters such as + ( [ . are matched literally.
    /// </summary>
    public static BsonRegularExpression Contains(string text) => new(Regex.Escape(text), "i");

    /// <summary>Loads the customer of each booking with one query (replaces Include(b => b.Customer)).</summary>
    public static async Task<List<Booking>> WithCustomersAsync(this MongoDbContext ctx, List<Booking> bookings)
    {
        var ids = bookings.Select(b => b.CustomerId).Distinct().ToList();
        if (ids.Count == 0) return bookings;
        var customers = (await ctx.Customers.Find(Builders<Customer>.Filter.In(c => c.Id, ids)).ToListAsync())
            .ToDictionary(c => c.Id);
        foreach (var b in bookings)
            b.Customer = customers.GetValueOrDefault(b.CustomerId);
        return bookings;
    }

    public static async Task<Booking?> WithCustomerAsync(this MongoDbContext ctx, Booking? booking)
    {
        if (booking != null) await ctx.WithCustomersAsync(new List<Booking> { booking });
        return booking;
    }

    /// <summary>Ids of customers whose name or mobile number contains the text (first step of a booking search, design D2).</summary>
    public static async Task<List<int>> CustomerIdsMatchingAsync(this MongoDbContext ctx, string text)
    {
        var pattern = Contains(text);
        var filter = Builders<Customer>.Filter.Or(
            Builders<Customer>.Filter.Regex(c => c.CustomerName, pattern),
            Builders<Customer>.Filter.Regex(c => c.MobileNumber, pattern));
        return await ctx.Customers.Find(filter).Project(c => c.Id).ToListAsync();
    }

    /// <summary>Bookings that take place (even partly) between two moments: start &lt; rangeEnd AND end &gt; rangeStart.</summary>
    public static FilterDefinition<Booking> Overlapping(DateTime rangeStart, DateTime rangeEnd) =>
        Builders<Booking>.Filter.Lt(b => b.StartDateTime, rangeEnd) & Builders<Booking>.Filter.Gt(b => b.EndDateTime, rangeStart);

    public static FilterDefinition<Booking> NotCancelled =>
        Builders<Booking>.Filter.Ne(b => b.Status, BookingStatus.Cancelled);

    /// <summary>
    /// Runs <paramref name="work"/> in a MongoDB transaction (snapshot reads, majority writes).
    /// When two transactions write the same document at the same moment, MongoDB rejects one and the driver
    /// runs it again from the start, so it sees the other's committed changes (design D7, D8).
    /// </summary>
    public static async Task<T> InTransactionAsync<T>(this MongoDbContext ctx, Func<IClientSessionHandle, Task<T>> work)
    {
        using var session = await ctx.Client.StartSessionAsync();
        var options = new TransactionOptions(ReadConcern.Snapshot, ReadPreference.Primary, WriteConcern.WMajority);
        return await session.WithTransactionAsync((s, _) => work(s), options);
    }
}
