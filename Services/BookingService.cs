using MongoDB.Bson;
using MongoDB.Driver;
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
    private readonly MongoDbContext _ctx;

    public BookingService(MongoDbContext ctx) => _ctx = ctx;

    private static FilterDefinitionBuilder<Booking> F => Builders<Booking>.Filter;

    // ======================= Queries =======================

    /// <summary>Booking list: search by name/mobile/booking no./event, date (events taking place that day), status.</summary>
    public async Task<PaginatedList<Booking>> SearchAsync(string? search, DateTime? date, BookingStatus? status, int page)
    {
        var filter = F.Empty;

        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            var pattern = MongoQuery.Contains(s);
            // Customer name/mobile live in "customers": find those ids first (design D2).
            var customerIds = await _ctx.CustomerIdsMatchingAsync(s);
            filter &= F.Or(
                F.In(b => b.CustomerId, customerIds),
                F.Regex(b => b.BookingNumber, pattern),
                F.Regex(b => b.EventName, pattern));
        }

        if (date.HasValue)
        {
            // Every event that takes place on this date, including multi-day events that started earlier.
            var dayStart = date.Value.Date;
            filter &= MongoQuery.Overlapping(dayStart, dayStart.AddDays(1));
        }

        if (status.HasValue)
            filter &= F.Eq(b => b.Status, status.Value);

        var query = _ctx.Bookings.Find(filter).SortByDescending(b => b.StartDateTime).ThenByDescending(b => b.Id);
        var result = await PaginatedList<Booking>.CreateAsync(query, page, PageSize);
        await _ctx.WithCustomersAsync(result);
        return result;
    }

    public async Task<Booking?> GetAsync(int id) =>
        await _ctx.WithCustomerAsync(await _ctx.Bookings.Find(b => b.Id == id).FirstOrDefaultAsync());

    /// <summary>Other bookings on the same day(s) as the given booking.</summary>
    public async Task<List<Booking>> GetSameDayBookingsAsync(Booking booking) =>
        (await GetBookingsInRangeAsync(booking.StartDate, booking.EndDate)).Where(b => b.Id != booking.Id).ToList();

    /// <summary>
    /// Returns active (not cancelled) bookings whose period overlaps [start, end).
    /// Works for single-day, multi-day and past-midnight events because full date+time values are compared:
    /// two periods overlap when existing.Start &lt; new.End AND new.Start &lt; existing.End.
    /// Back-to-back periods (one ends 2:00 PM, the next starts 2:00 PM) do NOT overlap.
    /// </summary>
    public async Task<List<Booking>> GetConflictsAsync(DateTime start, DateTime end, int? excludeBookingId = null,
        IClientSessionHandle? session = null)
    {
        var filter = MongoQuery.NotCancelled
                     & F.Lt(b => b.StartDateTime, end)
                     & F.Gt(b => b.EndDateTime, start);
        if (excludeBookingId != null)
            filter &= F.Ne(b => b.Id, excludeBookingId.Value);

        var find = session == null ? _ctx.Bookings.Find(filter) : _ctx.Bookings.Find(session, filter);
        var conflicts = await find.SortBy(b => b.StartDateTime).ThenBy(b => b.Id).ToListAsync();
        return await _ctx.WithCustomersAsync(conflicts);
    }

    /// <summary>All bookings (including cancelled) that take place on the given date, even partly.</summary>
    public Task<List<Booking>> GetBookingsForDateAsync(DateTime date) => GetBookingsInRangeAsync(date, date);

    /// <summary>All bookings (including cancelled) that take place, even partly, between two dates (inclusive).</summary>
    public async Task<List<Booking>> GetBookingsInRangeAsync(DateTime fromDate, DateTime toDate)
    {
        var rangeStart = fromDate.Date;
        var rangeEnd = toDate.Date.AddDays(1);
        var bookings = await _ctx.Bookings.Find(MongoQuery.Overlapping(rangeStart, rangeEnd))
            .SortBy(b => b.StartDateTime).ThenBy(b => b.Id)
            .ToListAsync();
        await _ctx.WithCustomersAsync(bookings);
        // Active bookings first, then cancelled ones; each group by start time (OrderBy is stable).
        return bookings.OrderBy(b => b.Status == BookingStatus.Cancelled).ToList();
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
    /// The availability check and the save run in one MongoDB transaction that first writes the shared
    /// "plot" lock document, so two admins cannot book the same slot at the same moment: MongoDB rejects
    /// one of the two transactions, which then runs again and sees the other booking (design D7).
    /// <paramref name="annotationsValid"/> = result of the DataAnnotations check done by the caller.
    /// </summary>
    public async Task<ServiceResult<Booking>> SaveAsync(BookingFormViewModel model, int? id, bool annotationsValid)
    {
        try
        {
            var result = await _ctx.InTransactionAsync(session => SaveInTransactionAsync(session, model, id, annotationsValid));
            if (result.Status != ResultStatus.Ok) return result;

            var booking = result.Value!;
            var message = id.HasValue
                ? $"Booking {booking.BookingNumber} updated successfully."
                : $"Booking {booking.BookingNumber} created: {Fmt.EventPeriod(booking)}.";
            return ServiceResult<Booking>.Ok(booking, message);
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey || ex.WriteError?.Code == 121)
        {
            // Unique booking number or a database rule rejected the save (the SQL version caught DbUpdateException).
            var conflict = new ValidationErrors();
            conflict.Add(string.Empty, "Another booking was saved at the same moment. Please check availability and try again.");
            return ServiceResult<Booking>.Invalid(conflict);
        }
    }

    private async Task<ServiceResult<Booking>> SaveInTransactionAsync(IClientSessionHandle session, BookingFormViewModel model, int? id, bool annotationsValid)
    {
        // Every booking save writes this one document first, so concurrent saves can't both succeed (D7).
        await _ctx.Locks.UpdateOneAsync(session,
            Builders<BsonDocument>.Filter.Eq("_id", "plot"), Builders<BsonDocument>.Update.Inc("v", 1));

        Booking? booking = null;
        if (id.HasValue)
        {
            booking = await _ctx.Bookings.Find(session, b => b.Id == id.Value).FirstOrDefaultAsync();
            if (booking == null) return ServiceResult<Booking>.NotFound();
            if (booking.Status == BookingStatus.Cancelled)
                return ServiceResult<Booking>.Conflict("Cancelled bookings cannot be edited.");
            model.BookingNumber = booking.BookingNumber;
        }

        var errors = await ValidateAsync(model, isNew: !id.HasValue, annotationsValid, session);
        if (!errors.IsValid || !annotationsValid) return ServiceResult<Booking>.Invalid(errors);

        // Mark the customer as "in use" in this transaction: a delete of the same customer at the same
        // moment then conflicts, so a booking can never point to a deleted customer (D8).
        var touched = await _ctx.Customers.UpdateOneAsync(session,
            c => c.Id == model.CustomerId!.Value, Builders<Customer>.Update.Inc(c => c.RowVersion, 1));
        if (touched.MatchedCount == 0)
        {
            errors.Add(nameof(model.CustomerId), "The selected customer does not exist.");
            return ServiceResult<Booking>.Invalid(errors);
        }

        if (booking == null)
        {
            booking = new Booking
            {
                Id = await _ctx.NextIdAsync(_ctx.Bookings, session),
                BookingNumber = await _ctx.NextBookingNumberAsync(DateTime.Now.Year, session),
                CreatedDate = DateTime.Now
            };
            CopyToEntity(model, booking);
            await _ctx.Bookings.InsertOneAsync(session, booking);
        }
        else
        {
            CopyToEntity(model, booking);
            booking.ModifiedDate = DateTime.Now;
            await _ctx.Bookings.ReplaceOneAsync(session, b => b.Id == booking.Id, booking);
        }

        return ServiceResult<Booking>.Ok(booking);
    }

    /// <summary>Cancels a booking and appends a dated note (with optional reason). The slot becomes free.</summary>
    public Task<ServiceResult<Booking>> CancelAsync(int id, string? reason) =>
        // In a transaction: an edit or completion of the same booking at the same moment conflicts and is re-run.
        _ctx.InTransactionAsync(async session =>
        {
            var booking = await _ctx.Bookings.Find(session, b => b.Id == id).FirstOrDefaultAsync();
            if (booking == null) return ServiceResult<Booking>.NotFound();

            if (booking.Status == BookingStatus.Cancelled)
                return ServiceResult<Booking>.Conflict("This booking is already cancelled.");

            booking.Status = BookingStatus.Cancelled;
            booking.ModifiedDate = DateTime.Now;

            var note = $"[Cancelled on {Fmt.DateTimeText(DateTime.Now)}]" +
                       (string.IsNullOrWhiteSpace(reason) ? "" : " Reason: " + reason.Trim());
            var notes = string.IsNullOrWhiteSpace(booking.Notes) ? note : booking.Notes + Environment.NewLine + note;
            booking.Notes = notes.Length > 500 ? notes[..500] : notes;

            await _ctx.Bookings.ReplaceOneAsync(session, b => b.Id == id, booking);
            return ServiceResult<Booking>.Ok(booking,
                $"Booking {booking.BookingNumber} has been cancelled. The date/time is now free.");
        });

    public Task<ServiceResult<Booking>> MarkCompletedAsync(int id) =>
        _ctx.InTransactionAsync(async session =>
        {
            var booking = await _ctx.Bookings.Find(session, b => b.Id == id).FirstOrDefaultAsync();
            if (booking == null) return ServiceResult<Booking>.NotFound();

            if (booking.Status == BookingStatus.Cancelled)
                return ServiceResult<Booking>.Conflict("A cancelled booking cannot be marked as completed.");

            booking.Status = BookingStatus.Completed;
            booking.ModifiedDate = DateTime.Now;
            await _ctx.Bookings.ReplaceOneAsync(session, b => b.Id == id, booking);
            return ServiceResult<Booking>.Ok(booking, $"Booking {booking.BookingNumber} marked as completed.");
        });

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
    private async Task<ValidationErrors> ValidateAsync(BookingFormViewModel model, bool isNew, bool annotationsValid, IClientSessionHandle session)
    {
        var errors = new ValidationErrors();
        model.EventName = model.EventName?.Trim() ?? string.Empty;
        model.AdvanceAmount ??= 0;

        if (model.CustomerId.HasValue && !await _ctx.Customers.Find(session, c => c.Id == model.CustomerId.Value).AnyAsync())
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
            model.StartDateTime!.Value, model.EndDateTime!.Value, isNew ? null : model.Id, session);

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
}

public record AvailabilityResult(bool? Available, string Message, List<AvailabilityBooking> Bookings);

public record AvailabilityBooking(int Id, string BookingNumber, string? Customer, string EventName, string Time, string Status, bool Overlaps);
