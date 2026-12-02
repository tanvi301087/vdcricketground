using PartyPlotBooking.Models;

namespace PartyPlotBooking.ViewModels;

/// <summary>Colour state of one calendar day.</summary>
public enum DayState
{
    Available,   // Green  - no active bookings
    Booked,      // Red    - at least one Confirmed / Completed booking
    Pending,     // Yellow - only Pending booking(s)
    Cancelled    // Grey   - only Cancelled booking(s), the date is free again
}

public class CalendarDay
{
    public DateTime Date { get; set; }
    public bool InCurrentMonth { get; set; }
    public bool IsToday { get; set; }
    public bool IsPast { get; set; }
    public DayState State { get; set; }
    public List<Booking> Bookings { get; set; } = new();

    public int ActiveCount => Bookings.Count(b => b.Status != BookingStatus.Cancelled);
    public bool HasMultiple => ActiveCount > 1;

    public string StateText => State switch
    {
        DayState.Booked => "Booked",
        DayState.Pending => "Pending",
        DayState.Cancelled => "Cancelled (Free)",
        _ => "Available"
    };
}

public class CalendarMonth
{
    public int Year { get; set; }
    public int Month { get; set; }
    public string Title => new DateTime(Year, Month, 1).ToString("MMMM yyyy");
    public List<List<CalendarDay>> Weeks { get; set; } = new();

    public IEnumerable<CalendarDay> DaysInMonth => Weeks.SelectMany(w => w).Where(d => d.InCurrentMonth);
}

public class CalendarViewModel
{
    public CalendarMonth Month { get; set; } = new();

    public DateTime PreviousMonth { get; set; }
    public DateTime NextMonth { get; set; }

    // Month summary
    public int BookedDays { get; set; }
    public int PendingDays { get; set; }
    public int AvailableDays { get; set; }
    public int MultipleBookingDays { get; set; }
    public int ActiveBookings { get; set; }

    public List<Booking> UpcomingBookings { get; set; } = new();
}

public class YearCalendarViewModel
{
    public int Year { get; set; }
    public List<CalendarMonth> Months { get; set; } = new();
    public int BookedDays { get; set; }
    public int PendingDays { get; set; }
}

public class DayBookingsViewModel
{
    public DateTime Date { get; set; }
    public bool IsPast { get; set; }
    public List<Booking> Bookings { get; set; } = new();
}
