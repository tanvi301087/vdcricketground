using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Services;

namespace PartyPlotBooking.Helpers;

public static class ControllerExtensions
{
    /// <summary>Copies service validation messages into ModelState ("" = form-level message).</summary>
    public static void AddErrors(this ControllerBase controller, ValidationErrors errors)
    {
        foreach (var (field, messages) in errors.Items)
            foreach (var message in messages)
                controller.ModelState.AddModelError(field, message);
    }
}
