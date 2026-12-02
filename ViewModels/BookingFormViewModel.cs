using System.ComponentModel.DataAnnotations;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.ViewModels;

/// <summary>
/// Request body for creating/updating a booking (POST/PUT /api/bookings). Keeps system fields
/// (booking number, created date, remaining amount) out of the request so the browser cannot set them.
/// </summary>
public class BookingFormViewModel
{
    /// <summary>Longest event that can be booked in one booking.</summary>
    public const int MaxEventDays = 31;

    public int Id { get; set; }

    public string? BookingNumber { get; set; }

    [Required(ErrorMessage = "Please select a customer.")]
    [Display(Name = "Customer")]
    public int? CustomerId { get; set; }

    [Required(ErrorMessage = "Please enter the event name or type.")]
    [StringLength(100)]
    [Display(Name = "Event Name / Type")]
    public string EventName { get; set; } = string.Empty;

    [Required(ErrorMessage = "Please select the event start date.")]
    [DataType(DataType.Date)]
    [Display(Name = "Event Start Date")]
    public DateTime? StartDate { get; set; }

    [Required(ErrorMessage = "Please enter the start time.")]
    [DataType(DataType.Time)]
    [Display(Name = "Start Time")]
    public TimeSpan? StartTime { get; set; }

    [Required(ErrorMessage = "Please select the event end date.")]
    [DataType(DataType.Date)]
    [Display(Name = "Event End Date")]
    public DateTime? EndDate { get; set; }

    [Required(ErrorMessage = "Please enter the end time.")]
    [DataType(DataType.Time)]
    [Display(Name = "End Time")]
    public TimeSpan? EndTime { get; set; }

    [Required(ErrorMessage = "Please enter the total amount.")]
    [Range(1, 999999999, ErrorMessage = "Total amount must be greater than zero.")]
    [Display(Name = "Total Amount (₹)")]
    public decimal? TotalAmount { get; set; }

    [Range(0, 999999999, ErrorMessage = "Advance amount cannot be negative.")]
    [Display(Name = "Advance Amount (₹)")]
    public decimal? AdvanceAmount { get; set; }

    [Display(Name = "Booking Status")]
    public BookingStatus Status { get; set; } = BookingStatus.Confirmed;

    [StringLength(500)]
    public string? Notes { get; set; }

    /// <summary>Start date + start time (null until both are entered).</summary>
    public DateTime? StartDateTime => StartDate.HasValue && StartTime.HasValue ? StartDate.Value.Date + StartTime.Value : null;

    /// <summary>End date + end time (null until both are entered).</summary>
    public DateTime? EndDateTime => EndDate.HasValue && EndTime.HasValue ? EndDate.Value.Date + EndTime.Value : null;
}
