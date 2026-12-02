using System.Globalization;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Helpers;

/// <summary>Text formatting used in API messages, calendar slot text and the Excel export
/// (the React app has the same rules in ClientApp/src/utils/format.ts).</summary>
public static class Fmt
{
    private static readonly CultureInfo MoneyCulture = LoadCulture();

    private static CultureInfo LoadCulture()
    {
        try { return CultureInfo.GetCultureInfo("en-IN"); }   // 1,00,000.00 style grouping
        catch (CultureNotFoundException) { return CultureInfo.InvariantCulture; }
    }

    public static string Money(decimal value) => "₹ " + value.ToString("N2", MoneyCulture);

    public static string Date(DateTime value) => value.ToString("dd MMM yyyy", CultureInfo.InvariantCulture);

    public static string DateTimeText(DateTime value) => value.ToString("dd MMM yyyy, hh:mm tt", CultureInfo.InvariantCulture);

    public static string Time(TimeSpan value) => DateTime.Today.Add(value).ToString("hh:mm tt", CultureInfo.InvariantCulture);

    public static string TimeRange(TimeSpan start, TimeSpan end) => $"{Time(start)} - {Time(end)}";

    /// <summary>Compact time for calendar cells, e.g. "10 AM" or "6:30 PM".</summary>
    public static string ShortTime(TimeSpan value) =>
        DateTime.Today.Add(value).ToString(value.Minutes == 0 ? "h tt" : "h:mm tt", CultureInfo.InvariantCulture);

    /// <summary>Full period on one line, e.g. "04 Dec 2026, 10:00 AM → 06 Dec 2026, 02:00 PM".</summary>
    public static string EventPeriod(Booking b) => b.IsMultiDay
        ? $"{DateTimeText(b.StartDateTime)} → {DateTimeText(b.EndDateTime)}"
        : $"{Date(b.StartDate)}, {TimeRange(b.StartTime, b.EndTime)}";

    /// <summary>
    /// The part of an event that falls on one calendar day:
    /// "10 AM–2 PM", "From 10 AM", "Until 2 PM" or "All day".
    /// </summary>
    public static string SlotForDay(Booking b, DateTime day, bool compact = true)
    {
        Func<TimeSpan, string> t = compact ? ShortTime : Time;
        var starts = b.StartDate == day.Date;
        var ends = b.EndDate == day.Date;
        var endText = b.EndTime == TimeSpan.Zero ? "midnight" : t(b.EndTime);

        if (starts && ends) return $"{t(b.StartTime)}–{endText}";
        if (starts) return $"From {t(b.StartTime)}";
        if (ends) return $"Until {endText}";
        return "All day";
    }

    public static string PaymentStatus(decimal total, decimal advance) =>
        advance <= 0 ? "Unpaid" : advance >= total ? "Fully Paid" : "Partially Paid";
}
