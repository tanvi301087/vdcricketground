using System.ComponentModel.DataAnnotations;

namespace PartyPlotBooking.ViewModels;

public class LoginViewModel
{
    [Required(ErrorMessage = "Please enter your username or email.")]
    [Display(Name = "Username or Email")]
    public string UserNameOrEmail { get; set; } = string.Empty;

    [Required(ErrorMessage = "Please enter your password.")]
    [DataType(DataType.Password)]
    public string Password { get; set; } = string.Empty;

    [Display(Name = "Remember me")]
    public bool RememberMe { get; set; }
}
