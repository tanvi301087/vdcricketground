using System.Globalization;
using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>Dashboard statistics. Cancelled bookings are excluded from active counts and money totals.</summary>
public class DashboardService
{
    private readonly MongoDbContext _ctx;

    public DashboardService(MongoDbContext ctx) => _ctx = ctx;

    public async Task<DashboardViewModel> GetAsync(int? year)
    {
        var today = DateTime.Today;
        var tomorrow = today.AddDays(1);
        var chartYear = year ?? today.Year;

        var f = Builders<Booking>.Filter;
        var bookings = _ctx.Bookings;
        var active = MongoQuery.NotCancelled;
        // Events taking place today (including multi-day events that started earlier)
        var takingPlaceToday = MongoQuery.Overlapping(today, tomorrow);
        var upcoming = f.Gte(b => b.StartDateTime, tomorrow) & f.Ne(b => b.Status, BookingStatus.Completed);

        // Money totals of active bookings, summed exactly as Decimal128.
        var totals = await bookings.Aggregate()
            .Match(active)
            .Group(new BsonDocument
            {
                { "_id", BsonNull.Value },
                { "total", new BsonDocument("$sum", "$totalAmount") },
                { "advance", new BsonDocument("$sum", "$advanceAmount") },
                { "remaining", new BsonDocument("$sum", "$remainingAmount") },
            })
            .FirstOrDefaultAsync();

        var vm = new DashboardViewModel
        {
            ChartYear = chartYear,
            TotalCustomers = (int)await _ctx.Customers.CountDocumentsAsync(FilterDefinition<Customer>.Empty),
            TotalBookings = (int)await bookings.CountDocumentsAsync(active),
            TodayBookings = (int)await bookings.CountDocumentsAsync(active & takingPlaceToday),
            UpcomingBookings = (int)await bookings.CountDocumentsAsync(active & upcoming),
            CompletedBookings = (int)await bookings.CountDocumentsAsync(f.Eq(b => b.Status, BookingStatus.Completed)),
            CancelledBookings = (int)await bookings.CountDocumentsAsync(f.Eq(b => b.Status, BookingStatus.Cancelled)),
            PendingBookings = (int)await bookings.CountDocumentsAsync(f.Eq(b => b.Status, BookingStatus.Pending)),
            ConfirmedBookings = (int)await bookings.CountDocumentsAsync(f.Eq(b => b.Status, BookingStatus.Confirmed)),
            TotalBookingAmount = totals?["total"].ToDecimal() ?? 0,
            TotalAdvanceReceived = totals?["advance"].ToDecimal() ?? 0,
            TotalRemainingAmount = totals?["remaining"].ToDecimal() ?? 0
        };

        // Monthly summary for the selected year (each booking counted in the month it starts).
        // Dates are stored as wall-clock values (design D4), so $month gives the local month.
        var yearStart = new DateTime(chartYear, 1, 1);
        var isActive = new BsonDocument("$ne", new BsonArray { "$status", nameof(BookingStatus.Cancelled) });
        var monthlyRows = await bookings.Aggregate()
            .Match(f.Gte(b => b.StartDateTime, yearStart) & f.Lt(b => b.StartDateTime, yearStart.AddYears(1)))
            .Group(new BsonDocument
            {
                { "_id", new BsonDocument("$month", "$startDateTime") },
                { "bookings", new BsonDocument("$sum", new BsonDocument("$cond", new BsonArray { isActive, 1, 0 })) },
                { "cancelled", new BsonDocument("$sum", new BsonDocument("$cond", new BsonArray { isActive, 0, 1 })) },
                { "amount", new BsonDocument("$sum", new BsonDocument("$cond", new BsonArray { isActive, "$totalAmount", 0 })) },
                { "advance", new BsonDocument("$sum", new BsonDocument("$cond", new BsonArray { isActive, "$advanceAmount", 0 })) },
            })
            .ToListAsync();
        var monthly = monthlyRows.Select(r => new
        {
            Month = r["_id"].ToInt32(),
            Bookings = r["bookings"].ToInt32(),
            Cancelled = r["cancelled"].ToInt32(),
            Amount = r["amount"].ToDecimal(),
            Advance = r["advance"].ToDecimal()
        }).ToList();

        for (var m = 1; m <= 12; m++)
        {
            var row = monthly.FirstOrDefault(x => x.Month == m);
            vm.MonthlySummary.Add(new MonthlySummaryRow
            {
                Month = m,
                MonthName = CultureInfo.InvariantCulture.DateTimeFormat.GetAbbreviatedMonthName(m),
                Bookings = row?.Bookings ?? 0,
                Cancelled = row?.Cancelled ?? 0,
                Amount = row?.Amount ?? 0,
                Advance = row?.Advance ?? 0
            });
        }

        vm.TodayList = await _ctx.WithCustomersAsync(await bookings.Find(active & takingPlaceToday)
            .SortBy(b => b.StartDateTime).ThenBy(b => b.Id)
            .ToListAsync());

        vm.RecentBookings = await _ctx.WithCustomersAsync(await bookings.Find(f.Empty)
            .SortByDescending(b => b.CreatedDate).ThenByDescending(b => b.Id)
            .Limit(6)
            .ToListAsync());

        vm.UpcomingList = await _ctx.WithCustomersAsync(await bookings.Find(active & upcoming)
            .SortBy(b => b.StartDateTime).ThenBy(b => b.Id)
            .Limit(6)
            .ToListAsync());

        return vm;
    }
}
