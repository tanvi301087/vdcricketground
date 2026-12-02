using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Api;

// Response shapes for the React frontend (JSON, camelCase).
// Dates are "yyyy-MM-dd" (DateOnly); date-times are local "yyyy-MM-ddTHH:mm:ss" without a time zone,
// exactly as stored in the database.

public record UserDto(int Id, string FullName, string Email, string Username, IReadOnlyList<string> Roles);

public record PagedResult<T>(IReadOnlyList<T> Items, int PageIndex, int TotalPages, int TotalCount, int FirstItem, int LastItem);

public record CustomerDto(
    int Id, string CustomerName, string MobileNumber, string? Email, string? Address, string? City,
    DateTime CreatedDate, DateTime? ModifiedDate);

public record CustomerDetailsDto(
    CustomerDto Customer, IReadOnlyList<BookingDto> Bookings,
    int ActiveBookings, decimal TotalAmount, decimal AdvanceAmount, decimal RemainingAmount);

public record BookingDto(
    int Id, string BookingNumber,
    int CustomerId, string CustomerName, string MobileNumber, string? CustomerEmail,
    string EventName,
    DateTime StartDateTime, DateTime EndDateTime,
    DateOnly StartDate, DateOnly EndDate, bool IsMultiDay, int NumberOfDays,
    decimal TotalAmount, decimal AdvanceAmount, decimal RemainingAmount, string PaymentStatus,
    BookingStatus Status, string? Notes, DateTime CreatedDate, DateTime? ModifiedDate);

public record BookingDetailsDto(BookingDto Booking, IReadOnlyList<BookingDto> SameDay);

public record DashboardDto(
    int TotalCustomers, int TotalBookings, int TodayBookings, int UpcomingBookings,
    int CompletedBookings, int CancelledBookings, int PendingBookings, int ConfirmedBookings,
    decimal TotalBookingAmount, decimal TotalAdvanceReceived, decimal TotalRemainingAmount,
    int ChartYear, IReadOnlyList<MonthlySummaryRow> MonthlySummary,
    IReadOnlyList<BookingDto> TodayList, IReadOnlyList<BookingDto> RecentBookings, IReadOnlyList<BookingDto> UpcomingList);

/// <summary>One booking's part of a calendar day, e.g. "From 10 AM" (computed on the server).</summary>
public record CalendarSlotDto(int BookingId, BookingStatus Status, string Text, string Title, string CustomerName, bool IsMultiDay);

public record CalendarDayDto(
    DateOnly Date, bool InCurrentMonth, bool IsToday, bool IsPast,
    DayState State, string StateText, int ActiveCount, bool HasMultiple,
    IReadOnlyList<CalendarSlotDto> Slots);

public record YearMonthDto(int Year, int Month);

public record CalendarMonthDto(
    int Year, int Month, string Title, YearMonthDto Previous, YearMonthDto Next,
    int BookedDays, int PendingDays, int AvailableDays, int MultipleBookingDays, int ActiveBookings,
    IReadOnlyList<IReadOnlyList<CalendarDayDto>> Weeks, IReadOnlyList<BookingDto> UpcomingBookings);

public record MiniMonthDto(int Year, int Month, string Title, int BookedCount, IReadOnlyList<IReadOnlyList<CalendarDayDto>> Weeks);

public record CalendarYearDto(int Year, int BookedDays, int PendingDays, IReadOnlyList<MiniMonthDto> Months);

/// <summary>Booking shown in the day popup, with the part of the event on that day (e.g. "Until 02:00 PM").</summary>
public record DayBookingDto(BookingDto Booking, string SlotText);

public record CalendarDayDetailsDto(
    DateOnly Date, bool IsPast, string StateText, int ActiveCount, IReadOnlyList<DayBookingDto> Bookings);

public record ReportFilterDto(string Type, DateOnly? FromDate, DateOnly? ToDate, string? Month, string? Customer, BookingStatus? Status);

public record ReportDto(
    ReportFilterDto Filter, string Title, string PeriodText, DateTime GeneratedAt,
    IReadOnlyList<BookingDto> Rows, IReadOnlyList<CustomerSummaryRow> CustomerSummary, IReadOnlyList<StatusSummaryRow> StatusSummary,
    int CountedBookings, decimal TotalAmount, decimal TotalAdvance, decimal TotalRemaining, bool TotalsExcludeCancelled);
