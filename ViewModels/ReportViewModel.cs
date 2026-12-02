using System.ComponentModel.DataAnnotations;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.ViewModels;

public static class ReportTypes
{
    public const string Daily = "daily";
    public const string Monthly = "monthly";
    public const string DateWise = "datewise";
    public const string CustomerWise = "customer";
    public const string Status = "status";
    public const string Payment = "payment";

    public static readonly Dictionary<string, string> Names = new()
    {
        [Daily] = "Daily Booking Report",
        [Monthly] = "Monthly Booking Report",
        [DateWise] = "Date-wise Booking Report",
        [CustomerWise] = "Customer-wise Booking Report",
        [Status] = "Booking Status Report",
        [Payment] = "Payment Report"
    };
}

/// <summary>Filter values (bound from the query string).</summary>
public class ReportFilter
{
    public string Type { get; set; } = ReportTypes.Daily;

    [DataType(DataType.Date)]
    [Display(Name = "From Date")]
    public DateTime? FromDate { get; set; }

    [DataType(DataType.Date)]
    [Display(Name = "To Date")]
    public DateTime? ToDate { get; set; }

    /// <summary>Monthly report: format yyyy-MM.</summary>
    public string? Month { get; set; }

    [Display(Name = "Customer Name / Mobile")]
    public string? Customer { get; set; }

    [Display(Name = "Booking Status")]
    public BookingStatus? Status { get; set; }
}

public class CustomerSummaryRow
{
    public string CustomerName { get; set; } = string.Empty;
    public string MobileNumber { get; set; } = string.Empty;
    public int TotalBookings { get; set; }
    public int CancelledBookings { get; set; }
    public decimal TotalAmount { get; set; }
    public decimal AdvanceAmount { get; set; }
    public decimal RemainingAmount { get; set; }
}

public class StatusSummaryRow
{
    public BookingStatus Status { get; set; }
    public int Count { get; set; }
    public decimal TotalAmount { get; set; }
    public decimal AdvanceAmount { get; set; }
    public decimal RemainingAmount { get; set; }
}

public class ReportViewModel
{
    public ReportFilter Filter { get; set; } = new();
    public string Title => ReportTypes.Names.TryGetValue(Filter.Type, out var t) ? t : "Booking Report";

    public DateTime From { get; set; }
    public DateTime To { get; set; }
    public string PeriodText => From == To
        ? From.ToString("dd MMM yyyy")
        : $"{From:dd MMM yyyy} to {To:dd MMM yyyy}";

    public List<Booking> Rows { get; set; } = new();
    public List<CustomerSummaryRow> CustomerSummary { get; set; } = new();
    public List<StatusSummaryRow> StatusSummary { get; set; } = new();

    // Totals (cancelled bookings excluded unless the report is filtered to "Cancelled")
    public int CountedBookings { get; set; }
    public decimal TotalAmount { get; set; }
    public decimal TotalAdvance { get; set; }
    public decimal TotalRemaining { get; set; }
    public bool TotalsExcludeCancelled { get; set; }
}
