using System.ComponentModel.DataAnnotations;
using MongoDB.Bson.Serialization.Attributes;

namespace PartyPlotBooking.Models;

public class Booking
{
    public int Id { get; set; }

    /// <summary>Auto generated, e.g. PPB-2026-0001.</summary>
    [Required, StringLength(20)]
    [Display(Name = "Booking No.")]
    public string BookingNumber { get; set; } = string.Empty;

    [Display(Name = "Customer")]
    public int CustomerId { get; set; }

    /// <summary>Loaded separately for display (like EF's Include); never stored inside the booking document.</summary>
    [BsonIgnore]
    public Customer? Customer { get; set; }

    [Required, StringLength(100)]
    [Display(Name = "Event Name / Type")]
    public string EventName { get; set; } = string.Empty;

    /// <summary>Event start: date + time (e.g. 04 Dec 2026 10:00 AM).</summary>
    [Display(Name = "Event Start")]
    public DateTime StartDateTime { get; set; }

    /// <summary>Event end: date + time. Can be on a later date for multi-day or past-midnight events.</summary>
    [Display(Name = "Event End")]
    public DateTime EndDateTime { get; set; }

    [Display(Name = "Total Amount")]
    public decimal TotalAmount { get; set; }

    [Display(Name = "Advance Amount")]
    public decimal AdvanceAmount { get; set; }

    /// <summary>Always TotalAmount - AdvanceAmount (set by the application on every save).</summary>
    [Display(Name = "Remaining Amount")]
    public decimal RemainingAmount { get; set; }

    public BookingStatus Status { get; set; } = BookingStatus.Confirmed;

    [StringLength(500)]
    public string? Notes { get; set; }

    [Display(Name = "Created Date")]
    public DateTime CreatedDate { get; set; } = DateTime.Now;

    [Display(Name = "Modified Date")]
    public DateTime? ModifiedDate { get; set; }

    // ---- Convenience values for display (not stored; do NOT use inside database queries) ----
    // Read-only properties are not mapped by the MongoDB driver, and [BsonIgnore] makes that explicit.

    [BsonIgnore] public DateTime StartDate => StartDateTime.Date;

    /// <summary>Last calendar day the event occupies (an event ending exactly at midnight ends the day before).</summary>
    [BsonIgnore] public DateTime EndDate => EndDateTime.TimeOfDay == TimeSpan.Zero && EndDateTime > StartDateTime
        ? EndDateTime.Date.AddDays(-1)
        : EndDateTime.Date;

    [BsonIgnore] public TimeSpan StartTime => StartDateTime.TimeOfDay;
    [BsonIgnore] public TimeSpan EndTime => EndDateTime.TimeOfDay;
    [BsonIgnore] public bool IsMultiDay => EndDate > StartDate;
    [BsonIgnore] public int NumberOfDays => (EndDate - StartDate).Days + 1;
}
