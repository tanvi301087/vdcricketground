using System.ComponentModel.DataAnnotations;
using MongoDB.Bson.Serialization.Attributes;

namespace PartyPlotBooking.Models;

public class Customer
{
    public int Id { get; set; }

    [Required(ErrorMessage = "Please enter the customer name.")]
    [StringLength(100)]
    [Display(Name = "Customer Name")]
    public string CustomerName { get; set; } = string.Empty;

    [Required(ErrorMessage = "Please enter the mobile number.")]
    [StringLength(15)]
    [RegularExpression(@"^\+?[0-9]{10,14}$", ErrorMessage = "Enter a valid mobile number (10 to 14 digits, optional +).")]
    [Display(Name = "Mobile Number")]
    public string MobileNumber { get; set; } = string.Empty;

    [EmailAddress(ErrorMessage = "Enter a valid email address.")]
    [StringLength(100)]
    [Display(Name = "Email Address")]
    public string? Email { get; set; }

    [StringLength(250)]
    public string? Address { get; set; }

    [StringLength(50)]
    public string? City { get; set; }

    [Display(Name = "Created Date")]
    public DateTime CreatedDate { get; set; } = DateTime.Now;

    [Display(Name = "Modified Date")]
    public DateTime? ModifiedDate { get; set; }

    /// <summary>
    /// Incremented whenever a booking for this customer is saved (inside the same transaction).
    /// A customer delete running at the same moment then conflicts, so a booking can never point
    /// to a deleted customer (replaces the SQL foreign key). Not shown anywhere.
    /// </summary>
    public int RowVersion { get; set; }

    /// <summary>Loaded separately for the details page (like EF's Include); never stored in the customer document.</summary>
    [BsonIgnore]
    public ICollection<Booking> Bookings { get; set; } = new List<Booking>();
}
