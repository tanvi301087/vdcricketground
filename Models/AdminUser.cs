using System.ComponentModel.DataAnnotations;

namespace PartyPlotBooking.Models;

public class AdminUser
{
    public int Id { get; set; }

    [Required, StringLength(100)]
    public string FullName { get; set; } = string.Empty;

    [Required, StringLength(50)]
    public string Username { get; set; } = string.Empty;

    [Required, StringLength(100), EmailAddress]
    public string Email { get; set; } = string.Empty;

    /// <summary>Salted PBKDF2 hash created by ASP.NET Core's PasswordHasher. Plain passwords are never stored.</summary>
    [Required, StringLength(500)]
    public string PasswordHash { get; set; } = string.Empty;

    public bool IsActive { get; set; } = true;

    public DateTime CreatedDate { get; set; } = DateTime.Now;

    public DateTime? LastLoginDate { get; set; }
}
