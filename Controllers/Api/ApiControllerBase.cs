using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Services;

namespace PartyPlotBooking.Controllers.Api;

/// <summary>
/// Base for the JSON API used by the React frontend.
/// Security comes from the global filters in Program.cs (logged-in Admin + antiforgery on POST/PUT/DELETE).
/// </summary>
[ApiController]
[Produces("application/json")]
public abstract class ApiControllerBase : ControllerBase
{
    /// <summary>Turns a failed service result into the matching HTTP response (400 / 404 / 409).</summary>
    protected ActionResult FromFailure<T>(ServiceResult<T> result)
    {
        switch (result.Status)
        {
            case ResultStatus.NotFound:
                return Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found", detail: "The requested record was not found.");
            case ResultStatus.Conflict:
                return Problem(statusCode: StatusCodes.Status409Conflict, title: "Not allowed", detail: result.Message);
            default:
                this.AddErrors(result.Errors);
                return ValidationProblem(ModelState);
        }
    }

    /// <summary>Response body for successful commands: the saved record plus the confirmation message shown to the admin.</summary>
    public record CommandResponse<T>(T Data, string? Message);
}
