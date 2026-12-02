namespace PartyPlotBooking.ViewModels;

/// <summary>One row in the customer list (customer + booking count).</summary>
public class CustomerListItem
{
    public int Id { get; set; }
    public string CustomerName { get; set; } = string.Empty;
    public string MobileNumber { get; set; } = string.Empty;
    public string? Email { get; set; }
    public string? City { get; set; }
    public DateTime CreatedDate { get; set; }
    public int BookingCount { get; set; }
}
