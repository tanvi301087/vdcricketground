using System.Globalization;
using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>Dashboard statistics. Cancelled bookings are excluded from active counts and money totals.</summary>
public class DashboardService
{
    private readonly AppDbContext _db;

    public DashboardService(AppDbContext db) => _db = db;

    public async Task<DashboardViewModel> GetAsync(int? year)
    {
        var today = DateTime.Today;
        var tomorrow = today.AddDays(1);
        var chartYear = year ?? today.Year;

        var all = _db.Bookings.AsNoTracking();
        var active = all.Where(b => b.Status != BookingStatus.Cancelled);

        var vm = new DashboardViewModel
        {
            ChartYear = chartYear,
            TotalCustomers = await _db.Customers.CountAsync(),
            TotalBookings = await active.CountAsync(),
            // Events taking place today (including multi-day events that started earlier)
            TodayBookings = await active.CountAsync(b => b.StartDateTime < tomorrow && b.EndDateTime > today),
            UpcomingBookings = await active.CountAsync(b => b.StartDateTime >= tomorrow && b.Status != BookingStatus.Completed),
            CompletedBookings = await all.CountAsync(b => b.Status == BookingStatus.Completed),
            CancelledBookings = await all.CountAsync(b => b.Status == BookingStatus.Cancelled),
            PendingBookings = await all.CountAsync(b => b.Status == BookingStatus.Pending),
            ConfirmedBookings = await all.CountAsync(b => b.Status == BookingStatus.Confirmed),
            TotalBookingAmount = await active.SumAsync(b => (decimal?)b.TotalAmount) ?? 0,
            TotalAdvanceReceived = await active.SumAsync(b => (decimal?)b.AdvanceAmount) ?? 0,
            TotalRemainingAmount = await active.SumAsync(b => (decimal?)b.RemainingAmount) ?? 0
        };

        // Monthly summary for the selected year (each booking counted in the month it starts)
        var monthly = await all
            .Where(b => b.StartDateTime.Year == chartYear)
            .GroupBy(b => b.StartDateTime.Month)
            .Select(g => new
            {
                Month = g.Key,
                Bookings = g.Count(b => b.Status != BookingStatus.Cancelled),
                Cancelled = g.Count(b => b.Status == BookingStatus.Cancelled),
                Amount = g.Where(b => b.Status != BookingStatus.Cancelled).Sum(b => (decimal?)b.TotalAmount) ?? 0,
                Advance = g.Where(b => b.Status != BookingStatus.Cancelled).Sum(b => (decimal?)b.AdvanceAmount) ?? 0
            })
            .ToListAsync();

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

        vm.TodayList = await active
            .Include(b => b.Customer)
            .Where(b => b.StartDateTime < tomorrow && b.EndDateTime > today)
            .OrderBy(b => b.StartDateTime)
            .ToListAsync();

        vm.RecentBookings = await all
            .Include(b => b.Customer)
            .OrderByDescending(b => b.CreatedDate)
            .Take(6)
            .ToListAsync();

        vm.UpcomingList = await active
            .Include(b => b.Customer)
            .Where(b => b.StartDateTime >= tomorrow && b.Status != BookingStatus.Completed)
            .OrderBy(b => b.StartDateTime)
            .Take(6)
            .ToListAsync();

        return vm;
    }
}
