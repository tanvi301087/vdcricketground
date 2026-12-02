namespace PartyPlotBooking.Models;

/// <summary>
/// Booking status. Stored in the database as text (e.g. "Confirmed") so it is easy to read in SQL.
/// Every status except Cancelled blocks the time slot.
/// </summary>
public enum BookingStatus
{
    Pending = 0,
    Confirmed = 1,
    Completed = 2,
    Cancelled = 3
}
