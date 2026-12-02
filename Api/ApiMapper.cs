using System.Security.Claims;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Models;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Api;

/// <summary>Maps entities and view models (built by the services) to API response DTOs.</summary>
public static class ApiMapper
{
    public static UserDto ToUserDto(ClaimsPrincipal user) => new(
        int.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : 0,
        user.FindFirstValue(ClaimTypes.Name) ?? "",
        user.FindFirstValue(ClaimTypes.Email) ?? "",
        user.FindFirstValue("Username") ?? "",
        user.FindAll(ClaimTypes.Role).Select(c => c.Value).ToList());

    public static PagedResult<TOut> ToPaged<TIn, TOut>(PaginatedList<TIn> page, Func<TIn, TOut> map) =>
        new(page.Select(map).ToList(), page.PageIndex, page.TotalPages, page.TotalCount, page.FirstItemNumber, page.LastItemNumber);

    public static CustomerDto ToDto(Customer c) =>
        new(c.Id, c.CustomerName, c.MobileNumber, c.Email, c.Address, c.City, c.CreatedDate, c.ModifiedDate);

    public static CustomerDetailsDto ToDetailsDto(Customer c)
    {
        var active = c.Bookings.Where(b => b.Status != BookingStatus.Cancelled).ToList();
        return new CustomerDetailsDto(
            ToDto(c),
            c.Bookings.Select(b => ToDto(b, c)).ToList(),
            active.Count, active.Sum(b => b.TotalAmount), active.Sum(b => b.AdvanceAmount), active.Sum(b => b.RemainingAmount));
    }

    public static BookingDto ToDto(Booking b, Customer? customer = null)
    {
        var cust = customer ?? b.Customer;
        return new BookingDto(
            b.Id, b.BookingNumber,
            b.CustomerId, cust?.CustomerName ?? "", cust?.MobileNumber ?? "", cust?.Email,
            b.EventName,
            b.StartDateTime, b.EndDateTime,
            DateOnly.FromDateTime(b.StartDate), DateOnly.FromDateTime(b.EndDate), b.IsMultiDay, b.NumberOfDays,
            b.TotalAmount, b.AdvanceAmount, b.RemainingAmount, Fmt.PaymentStatus(b.TotalAmount, b.AdvanceAmount),
            b.Status, b.Notes, b.CreatedDate, b.ModifiedDate);
    }

    public static List<BookingDto> ToDtos(IEnumerable<Booking> bookings) => bookings.Select(b => ToDto(b)).ToList();

    public static DashboardDto ToDto(DashboardViewModel vm) => new(
        vm.TotalCustomers, vm.TotalBookings, vm.TodayBookings, vm.UpcomingBookings,
        vm.CompletedBookings, vm.CancelledBookings, vm.PendingBookings, vm.ConfirmedBookings,
        vm.TotalBookingAmount, vm.TotalAdvanceReceived, vm.TotalRemainingAmount,
        vm.ChartYear, vm.MonthlySummary,
        ToDtos(vm.TodayList), ToDtos(vm.RecentBookings), ToDtos(vm.UpcomingList));

    public static CalendarDayDto ToDto(CalendarDay day) => new(
        DateOnly.FromDateTime(day.Date), day.InCurrentMonth, day.IsToday, day.IsPast,
        day.State, day.StateText, day.ActiveCount, day.HasMultiple,
        day.Bookings
            .Where(b => b.Status != BookingStatus.Cancelled)
            .Select(b => new CalendarSlotDto(
                b.Id, b.Status, Fmt.SlotForDay(b, day.Date), $"{b.EventName}: {Fmt.EventPeriod(b)}",
                b.Customer?.CustomerName ?? "", b.IsMultiDay))
            .ToList());

    private static List<IReadOnlyList<CalendarDayDto>> ToWeeks(CalendarMonth month) =>
        month.Weeks.Select(w => (IReadOnlyList<CalendarDayDto>)w.Select(ToDto).ToList()).ToList();

    public static CalendarMonthDto ToDto(CalendarViewModel vm) => new(
        vm.Month.Year, vm.Month.Month, vm.Month.Title,
        new YearMonthDto(vm.PreviousMonth.Year, vm.PreviousMonth.Month),
        new YearMonthDto(vm.NextMonth.Year, vm.NextMonth.Month),
        vm.BookedDays, vm.PendingDays, vm.AvailableDays, vm.MultipleBookingDays, vm.ActiveBookings,
        ToWeeks(vm.Month), ToDtos(vm.UpcomingBookings));

    public static CalendarYearDto ToDto(YearCalendarViewModel vm) => new(
        vm.Year, vm.BookedDays, vm.PendingDays,
        vm.Months.Select(m => new MiniMonthDto(
            m.Year, m.Month, m.Title,
            m.DaysInMonth.Count(d => d.State == DayState.Booked),
            ToWeeks(m))).ToList());

    /// <summary>Day popup. Same state wording as before: a day with only cancelled bookings is "Available".</summary>
    public static CalendarDayDetailsDto ToDto(DayBookingsViewModel vm)
    {
        var active = vm.Bookings.Where(b => b.Status != BookingStatus.Cancelled).ToList();
        var stateText =
            active.Any(b => b.Status is BookingStatus.Confirmed or BookingStatus.Completed) ? "Booked" :
            active.Any() ? "Pending" : "Available";

        return new CalendarDayDetailsDto(
            DateOnly.FromDateTime(vm.Date), vm.IsPast, stateText, active.Count,
            vm.Bookings.Select(b => new DayBookingDto(
                ToDto(b),
                b.IsMultiDay ? Fmt.SlotForDay(b, vm.Date, compact: false) : Fmt.TimeRange(b.StartTime, b.EndTime)))
                .ToList());
    }

    public static ReportDto ToDto(ReportViewModel vm) => new(
        new ReportFilterDto(
            vm.Filter.Type,
            vm.Filter.FromDate.HasValue ? DateOnly.FromDateTime(vm.Filter.FromDate.Value) : null,
            vm.Filter.ToDate.HasValue ? DateOnly.FromDateTime(vm.Filter.ToDate.Value) : null,
            vm.Filter.Month, vm.Filter.Customer, vm.Filter.Status),
        vm.Title, vm.PeriodText, DateTime.Now,
        ToDtos(vm.Rows), vm.CustomerSummary, vm.StatusSummary,
        vm.CountedBookings, vm.TotalAmount, vm.TotalAdvance, vm.TotalRemaining, vm.TotalsExcludeCancelled);
}
