using System.Data;
using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Data;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>
/// The core booking rules in one place: availability, validation, saving, cancelling,
/// completing and booking numbers. Used by the API controllers.
/// </summary>
public class BookingService
{
    public const int PageSize = 10;
    private readonly AppDbContext _db;

    public BookingService(AppDbContext db) => _db = db;

    // ======================= Queries =======================

    /// <summary>Booking list: search by name/mobile/booking no./event, date (events taking place that day), status.</summary>
    public Task<PaginatedList<Booking>> SearchAsync(string? search, DateTime? date, BookingStatus? status, int page)
    {
        var query = _db.Bookings.AsNoTracking().Include(b => b.Customer).AsQueryable();

        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            query = query.Where(b => b.Customer!.CustomerName.Contains(s)
                                     || b.Customer.MobileNumber.Contains(s)
                                     || b.BookingNumber.Contains(s)
                                     || b.EventName.Contains(s));
        }

        if (date.HasValue)
        {
            // Every event that takes place on this date, including multi-day events that started earlier.
            var dayStart = date.Value.Date;
            var dayEnd = dayStart.AddDays(1);
            query = query.Where(b => b.StartDateTime < dayEnd && b.EndDateTime > dayStart);
        }

        if (status.HasValue)
            query = query.Where(b => b.Status == status.Value);

        query = query.OrderByDescending(b => b.StartDateTime);
        return PaginatedList<Booking>.CreateAsync(query, page, PageSize);
    }

    public Task<Booking?> GetAsync(int id) =>
        _db.Bookings.AsNoTracking().Include(b => b.Customer).FirstOrDefaultAsync(b => b.Id == id);

    /// <summary>Other bookings on the same day(s) as the given booking.</summary>
    public async Task<List<Booking>> GetSameDayBookingsAsync(Booking booking) =>
        (await GetBookingsInRangeAsync(booking.StartDate, booking.EndDate)).Where(b => b.Id != booking.Id).ToList();

    /// <summary>
    /// Returns active (not cancelled) bookings whose period overlaps [start, end).
    /// Works for single-day, multi-day and past-midnight events because full date+time values are compared:
    /// two periods overlap when existing.Start &lt; new.End AND new.Start &lt; existing.End.
    /// Back-to-back periods (one ends 2:00 PM, the next starts 2:00 PM) do NOT overlap.
    /// </summary>
    public Task<List<Booking>> GetConflictsAsync(DateTime start, DateTime end, int? excludeBookingId = null)
    {
        return _db.Bookings
            .AsNoTracking()
            .Include(b => b.Customer)
            .Where(b => b.Status != BookingStatus.Cancelled
                        && (excludeBookingId == null || b.Id != excludeBookingId)
                        && b.StartDateTime < end
                        && start < b.EndDateTime)
            .OrderBy(b => b.StartDateTime)
            .ToListAsync();
    }

    /// <summary>All bookings (including cancelled) that take place on the given date, even partly.</summary>
    public Task<List<Booking>> GetBookingsForDateAsync(DateTime date) => GetBookingsInRangeAsync(date, date);

    /// <summary>All bookings (including cancelled) that take place, even partly, between two dates (inclusive).</summary>
    public Task<List<Booking>> GetBookingsInRangeAsync(DateTime fromDate, DateTime toDate)
    {
        var rangeStart = fromDate.Date;
        var rangeEnd = toDate.Date.AddDays(1);
        return _db.Bookings
            .AsNoTracking()
            .Include(b => b.Customer)
            .Where(b => b.StartDateTime < rangeEnd && b.EndDateTime > rangeStart)
            .OrderBy(b => b.Status == BookingStatus.Cancelled)
            .ThenBy(b => b.StartDateTime)
            .ToListAsync();
    }

    /// <summary>Form values for editing an existing booking.</summary>
    public static BookingFormViewModel ToForm(Booking booking) => new()
    {
        Id = booking.Id,
        BookingNumber = booking.BookingNumber,
        CustomerId = booking.CustomerId,
        EventName = booking.EventName,
        StartDate = booking.StartDateTime.Date,
        StartTime = booking.StartDateTime.TimeOfDay,
        EndDate = booking.EndDateTime.Date,
        EndTime = booking.EndDateTime.TimeOfDay,
        TotalAmount = booking.TotalAmount,
        AdvanceAmount = booking.AdvanceAmount,
        Status = booking.Status,
        Notes = booking.Notes
    };

    // ======================= Commands =======================

    /// <summary>
    /// Creates (<paramref name="id"/> null) or updates a booking.
    /// The availability check and the save run in one serializable transaction,
    /// so two admins cannot book the same slot at the same moment.
    /// <paramref name="annotationsValid"/> = result of the DataAnnotations check done by the caller.
    /// </summary>
    public async Task<ServiceResult<Booking>> SaveAsync(BookingFormViewModel model, int? id, bool annotationsValid)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);

        Booking? booking = null;
        if (id.HasValue)
        {
            booking = await _db.Bookings.FirstOrDefaultAsync(b => b.Id == id.Value);
            if (booking == null) return ServiceResult<Booking>.NotFound();
            if (booking.Status == BookingStatus.Cancelled)
                return ServiceResult<Booking>.Conflict("Cancelled bookings cannot be edited.");
            model.BookingNumber = booking.BookingNumber;
        }

        var errors = await ValidateAsync(model, isNew: !id.HasValue, annotationsValid);
        if (!errors.IsValid || !annotationsValid) return ServiceResult<Booking>.Invalid(errors);

        if (booking == null)
        {
            booking = new Booking
            {
                BookingNumber = await GenerateBookingNumberAsync(),
                CreatedDate = DateTime.Now
            };
            CopyToEntity(model, booking);
            _db.Bookings.Add(booking);
        }
        else
        {
            CopyToEntity(model, booking);
            booking.ModifiedDate = DateTime.Now;
        }

        try
        {
            await _db.SaveChangesAsync();
            await transaction.CommitAsync();
        }
        catch (DbUpdateException)
        {
            var conflict = new ValidationErrors();
            conflict.Add(string.Empty, "Another booking was saved at the same moment. Please check availability and try again.");
            return ServiceResult<Booking>.Invalid(conflict);
        }

        var message = id.HasValue
            ? $"Booking {booking.BookingNumber} updated successfully."
            : $"Booking {booking.BookingNumber} created: {Fmt.EventPeriod(booking)}.";
        return ServiceResult<Booking>.Ok(booking, message);
    }

    /// <summary>Cancels a booking and appends a dated note (with optional reason). The slot becomes free.</summary>
    public async Task<ServiceResult<Booking>> CancelAsync(int id, string? reason)
    {
        var booking = await _db.Bookings.FindAsync(id);
        if (booking == null) return ServiceResult<Booking>.NotFound();

        if (booking.Status == BookingStatus.Cancelled)
            return ServiceResult<Booking>.Conflict("This booking is already cancelled.");

        booking.Status = BookingStatus.Cancelled;
        booking.ModifiedDate = DateTime.Now;

        var note = $"[Cancelled on {Fmt.DateTimeText(DateTime.Now)}]" +
                   (string.IsNullOrWhiteSpace(reason) ? "" : " Reason: " + reason.Trim());
        var notes = string.IsNullOrWhiteSpace(booking.Notes) ? note : booking.Notes + Environment.NewLine + note;
        booking.Notes = notes.Length > 500 ? notes[..500] : notes;

        await _db.SaveChangesAsync();
        return ServiceResult<Booking>.Ok(booking,
            $"Booking {booking.BookingNumber} has been cancelled. The date/time is now free.");
    }

    public async Task<ServiceResult<Booking>> MarkCompletedAsync(int id)
    {
        var booking = await _db.Bookings.FindAsync(id);
        if (booking == null) return ServiceResult<Booking>.NotFound();

        if (booking.Status == BookingStatus.Cancelled)
            return ServiceResult<Booking>.Conflict("A cancelled booking cannot be marked as completed.");

        booking.Status = BookingStatus.Completed;
        booking.ModifiedDate = DateTime.Now;
        await _db.SaveChangesAsync();
        return ServiceResult<Booking>.Ok(booking, $"Booking {booking.BookingNumber} marked as completed.");
    }

    // ======================= Availability =======================

    /// <summary>Live availability check used by the booking form.</summary>
    public async Task<AvailabilityResult> CheckAvailabilityAsync(DateTime startDate, TimeSpan? startTime, DateTime? endDate, TimeSpan? endTime, int? excludeId)
    {
        var lastDate = (endDate ?? startDate).Date;
        if (lastDate < startDate.Date) lastDate = startDate.Date;
        if ((lastDate - startDate.Date).Days >= BookingFormViewModel.MaxEventDays)
            lastDate = startDate.Date.AddDays(BookingFormViewModel.MaxEventDays - 1);

        var rangeBookings = (await GetBookingsInRangeAsync(startDate, lastDate))
            .Where(b => b.Id != excludeId && b.Status != BookingStatus.Cancelled)
            .ToList();

        DateTime? start = startTime.HasValue ? startDate.Date + startTime.Value : null;
        DateTime? end = endDate.HasValue && endTime.HasValue ? endDate.Value.Date + endTime.Value : null;

        var dateText = lastDate > startDate.Date
            ? $"{Fmt.Date(startDate)} to {Fmt.Date(lastDate)}"
            : Fmt.Date(startDate);

        bool? available = null;
        string message;

        if (start.HasValue && end.HasValue && end > start)
        {
            var conflicts = rangeBookings.Where(b => b.StartDateTime < end && start < b.EndDateTime).ToList();
            available = conflicts.Count == 0;
            message = available.Value
                ? $"Available: {Fmt.DateTimeText(start.Value)} to {Fmt.DateTimeText(end.Value)} is free."
                : $"Not available: this period overlaps {conflicts.Count} existing booking(s).";
        }
        else if (start.HasValue && end.HasValue)
        {
            message = "The event end must be later than the event start.";
        }
        else
        {
            message = rangeBookings.Count == 0
                ? $"{dateText}: fully available."
                : $"{dateText}: {rangeBookings.Count} booking(s). Choose a time that does not overlap.";
        }

        return new AvailabilityResult(
            available,
            message,
            rangeBookings.Select(b => new AvailabilityBooking(
                b.Id,
                b.BookingNumber,
                b.Customer?.CustomerName,
                b.EventName,
                Fmt.EventPeriod(b),
                b.Status.ToString(),
                start.HasValue && end.HasValue && b.StartDateTime < end && start < b.EndDateTime)).ToList());
    }

    // ======================= Helpers =======================

    /// <summary>Business-rule validation (the DataAnnotations are checked by the caller).</summary>
    private async Task<ValidationErrors> ValidateAsync(BookingFormViewModel model, bool isNew, bool annotationsValid)
    {
        var errors = new ValidationErrors();
        model.EventName = model.EventName?.Trim() ?? string.Empty;
        model.AdvanceAmount ??= 0;

        if (model.CustomerId.HasValue && !await _db.Customers.AnyAsync(c => c.Id == model.CustomerId))
            errors.Add(nameof(model.CustomerId), "The selected customer does not exist.");

        if (isNew && model.StartDate.HasValue && model.StartDate.Value.Date < DateTime.Today)
            errors.Add(nameof(model.StartDate), "Event start date cannot be in the past.");

        if (model.StartDate.HasValue && model.EndDate.HasValue && model.EndDate.Value.Date < model.StartDate.Value.Date)
            errors.Add(nameof(model.EndDate), "Event end date cannot be before the start date.");
        else if (model.StartDateTime.HasValue && model.EndDateTime.HasValue)
        {
            if (model.EndDateTime <= model.StartDateTime)
                errors.Add(nameof(model.EndTime),
                    "End time must be later than start time. For an event that ends after midnight, set the end date to the next day.");
            else if ((model.EndDateTime.Value - model.StartDateTime.Value).TotalDays > BookingFormViewModel.MaxEventDays)
                errors.Add(nameof(model.EndDate),
                    $"An event cannot be longer than {BookingFormViewModel.MaxEventDays} days.");
        }

        if (model.TotalAmount.HasValue && model.AdvanceAmount > model.TotalAmount)
            errors.Add(nameof(model.AdvanceAmount), "Advance payment cannot be greater than the total amount.");

        if (model.Status == BookingStatus.Cancelled)
            errors.Add(nameof(model.Status), "Use the \"Cancel Booking\" button to cancel a booking.");

        // Only check the calendar when the rest of the form is valid.
        if (!errors.IsValid || !annotationsValid) return errors;

        var conflicts = await GetConflictsAsync(
            model.StartDateTime!.Value, model.EndDateTime!.Value, isNew ? null : model.Id);

        foreach (var c in conflicts)
        {
            errors.Add(string.Empty,
                $"Not available: the party plot is already booked for {Fmt.EventPeriod(c)} " +
                $"({c.BookingNumber} - {c.Customer?.CustomerName}, {c.Status}). " +
                "Please choose other dates or a time that does not overlap.");
        }
        return errors;
    }

    private static void CopyToEntity(BookingFormViewModel model, Booking booking)
    {
        booking.CustomerId = model.CustomerId!.Value;
        booking.EventName = model.EventName;
        booking.StartDateTime = model.StartDateTime!.Value;
        booking.EndDateTime = model.EndDateTime!.Value;
        booking.TotalAmount = model.TotalAmount!.Value;
        booking.AdvanceAmount = model.AdvanceAmount ?? 0;
        booking.RemainingAmount = booking.TotalAmount - booking.AdvanceAmount;   // business rule
        booking.Status = model.Status;
        booking.Notes = string.IsNullOrWhiteSpace(model.Notes) ? null : model.Notes.Trim();
    }

    /// <summary>Generates the next booking number for the year, e.g. PPB-2026-0007.</summary>
    public async Task<string> GenerateBookingNumberAsync()
    {
        var prefix = $"PPB-{DateTime.Now:yyyy}-";

        var last = await _db.Bookings
            .Where(b => b.BookingNumber.StartsWith(prefix))
            .OrderByDescending(b => b.BookingNumber)
            .Select(b => b.BookingNumber)
            .FirstOrDefaultAsync();

        var next = 1;
        if (last != null && int.TryParse(last.Substring(prefix.Length), out var lastNumber))
            next = lastNumber + 1;

        return prefix + next.ToString("D4");
    }
}

public record AvailabilityResult(bool? Available, string Message, List<AvailabilityBooking> Bookings);

public record AvailabilityBooking(int Id, string BookingNumber, string? Customer, string EventName, string Time, string Status, bool Overlaps);
