using PartyPlotBooking.Models;

namespace PartyPlotBooking.ViewModels;

public class DashboardViewModel
{
    public int TotalCustomers { get; set; }
    public int TotalBookings { get; set; }        // active = excluding cancelled
    public int TodayBookings { get; set; }
    public int UpcomingBookings { get; set; }
    public int CompletedBookings { get; set; }
    public int CancelledBookings { get; set; }
    public int PendingBookings { get; set; }
    public int ConfirmedBookings { get; set; }

    public decimal TotalBookingAmount { get; set; }
    public decimal TotalAdvanceReceived { get; set; }
    public decimal TotalRemainingAmount { get; set; }

    public int ChartYear { get; set; }
    public List<MonthlySummaryRow> MonthlySummary { get; set; } = new();

    public List<Booking> TodayList { get; set; } = new();
    public List<Booking> RecentBookings { get; set; } = new();
    public List<Booking> UpcomingList { get; set; } = new();
}

public class MonthlySummaryRow
{
    public int Month { get; set; }
    public string MonthName { get; set; } = string.Empty;
    public int Bookings { get; set; }
    public int Cancelled { get; set; }
    public decimal Amount { get; set; }
    public decimal Advance { get; set; }
}
