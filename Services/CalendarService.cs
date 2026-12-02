using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>
/// Booking calendar - which dates are booked or free.
///   Green  = Available        Red  = Booked (Confirmed / Completed)
///   Yellow = Pending only     Grey = Only cancelled bookings (date is free again)
/// </summary>
public class CalendarService
{
    private readonly AppDbContext _db;
    private readonly BookingService _bookingService;

    public CalendarService(AppDbContext db, BookingService bookingService)
    {
        _db = db;
        _bookingService = bookingService;
    }

    /// <summary>Monthly view: 6-week grid, month summary and upcoming bookings.</summary>
    public async Task<CalendarViewModel> GetMonthAsync(int? year, int? month)
    {
        var today = DateTime.Today;
        var first = SafeMonth(year ?? today.Year, month ?? today.Month);

        var gridStart = first.AddDays(-(int)first.DayOfWeek);            // Sunday on/before the 1st
        var gridEnd = gridStart.AddDays(41);                              // 6 weeks

        var bookings = await _bookingService.GetBookingsInRangeAsync(gridStart, gridEnd);
        var calendarMonth = BuildMonth(first.Year, first.Month, bookings, fullGrid: true);
        var monthDays = calendarMonth.DaysInMonth.ToList();

        return new CalendarViewModel
        {
            Month = calendarMonth,
            PreviousMonth = first.AddMonths(-1),
            NextMonth = first.AddMonths(1),
            BookedDays = monthDays.Count(d => d.State == DayState.Booked),
            PendingDays = monthDays.Count(d => d.State == DayState.Pending),
            AvailableDays = monthDays.Count(d => !d.IsPast && (d.State == DayState.Available || d.State == DayState.Cancelled)),
            MultipleBookingDays = monthDays.Count(d => d.HasMultiple),
            ActiveBookings = monthDays.Sum(d => d.ActiveCount),
            UpcomingBookings = await _db.Bookings.AsNoTracking()
                .Include(b => b.Customer)
                .Where(b => b.EndDateTime > today          // includes events already in progress
                            && b.Status != BookingStatus.Cancelled
                            && b.Status != BookingStatus.Completed)
                .OrderBy(b => b.StartDateTime)
                .Take(8)
                .ToListAsync()
        };
    }

    /// <summary>Year view: 12 compact month grids.</summary>
    public async Task<YearCalendarViewModel> GetYearAsync(int? year)
    {
        var y = Math.Clamp(year ?? DateTime.Today.Year, 2000, 2100);
        var bookings = await _bookingService.GetBookingsInRangeAsync(new DateTime(y, 1, 1), new DateTime(y, 12, 31));

        var vm = new YearCalendarViewModel { Year = y };
        for (var m = 1; m <= 12; m++)
            vm.Months.Add(BuildMonth(y, m, bookings, fullGrid: false));

        var allDays = vm.Months.SelectMany(m => m.DaysInMonth).ToList();
        vm.BookedDays = allDays.Count(d => d.State == DayState.Booked);
        vm.PendingDays = allDays.Count(d => d.State == DayState.Pending);
        return vm;
    }

    /// <summary>All bookings on one date (the popup shown when a date is clicked).</summary>
    public async Task<DayBookingsViewModel> GetDayAsync(DateTime date) => new()
    {
        Date = date.Date,
        IsPast = date.Date < DateTime.Today,
        Bookings = await _bookingService.GetBookingsForDateAsync(date)
    };

    /// <summary>Colour state of a day, from the bookings that occupy it.</summary>
    public static DayState GetState(IEnumerable<Booking> bookings)
    {
        var list = bookings.ToList();
        if (list.Count == 0) return DayState.Available;
        if (list.Any(b => b.Status is BookingStatus.Confirmed or BookingStatus.Completed)) return DayState.Booked;
        if (list.Any(b => b.Status == BookingStatus.Pending)) return DayState.Pending;
        return DayState.Cancelled;
    }

    private static DateTime SafeMonth(int year, int month)
    {
        year = Math.Clamp(year, 2000, 2100);
        month = Math.Clamp(month, 1, 12);
        return new DateTime(year, month, 1);
    }

    private static CalendarMonth BuildMonth(int year, int month, List<Booking> bookings, bool fullGrid)
    {
        var today = DateTime.Today;
        var first = new DateTime(year, month, 1);
        var start = first.AddDays(-(int)first.DayOfWeek);
        var weeks = fullGrid ? 6 : (int)Math.Ceiling(((int)first.DayOfWeek + DateTime.DaysInMonth(year, month)) / 7.0);

        var result = new CalendarMonth { Year = year, Month = month };

        for (var w = 0; w < weeks; w++)
        {
            var week = new List<CalendarDay>();
            for (var d = 0; d < 7; d++)
            {
                var date = start.AddDays(w * 7 + d);
                // Every booking that occupies this day, including multi-day events.
                var dayBookings = bookings
                    .Where(b => b.StartDate <= date && b.EndDate >= date)
                    .OrderBy(b => b.StartDateTime)
                    .ToList();

                week.Add(new CalendarDay
                {
                    Date = date,
                    InCurrentMonth = date.Month == month,
                    IsToday = date == today,
                    IsPast = date < today,
                    Bookings = dayBookings,
                    State = GetState(dayBookings)
                });
            }
            result.Weeks.Add(week);
        }
        return result;
    }
}
