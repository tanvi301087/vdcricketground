using System.Security.Claims;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Api;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Controllers.Api;

/// <summary>Login, logout and current-user endpoints. Same cookie authentication as before.</summary>
[Route("api/auth")]
[AllowAnonymous]
public class AuthApiController : ApiControllerBase
{
    /// <summary>Readable cookie that Axios copies into the X-XSRF-TOKEN header on POST/PUT/DELETE.</summary>
    public const string XsrfCookieName = "XSRF-TOKEN";

    private readonly AuthService _auth;
    private readonly IAntiforgery _antiforgery;

    public AuthApiController(AuthService auth, IAntiforgery antiforgery)
    {
        _auth = auth;
        _antiforgery = antiforgery;
    }

    /// <summary>
    /// GET /api/auth/me: the logged-in admin, or 401. Always issues a fresh CSRF token cookie,
    /// so the React app calls this once on start-up before any POST (including login).
    /// </summary>
    [HttpGet("me")]
    public ActionResult<UserDto> Me()
    {
        IssueXsrfToken();
        if (User.Identity?.IsAuthenticated != true || !User.IsInRole("Admin"))
            return Problem(statusCode: StatusCodes.Status401Unauthorized, title: "Not logged in");
        return ApiMapper.ToUserDto(User);
    }

    /// <summary>POST /api/auth/login: { userNameOrEmail, password, rememberMe }.</summary>
    [HttpPost("login")]
    public async Task<ActionResult<UserDto>> Login(LoginViewModel model)
    {
        if (!ModelState.IsValid) return ValidationProblem(ModelState);

        var admin = await _auth.AuthenticateAsync(model.UserNameOrEmail, model.Password);
        if (admin == null)
        {
            ModelState.AddModelError(string.Empty, AuthService.InvalidLoginMessage);
            return ValidationProblem(ModelState);
        }

        var principal = AuthService.CreatePrincipal(admin);
        await HttpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            principal,
            new AuthenticationProperties { IsPersistent = model.RememberMe });

        // The CSRF token is tied to the user, so issue a new one for the logged-in admin.
        HttpContext.User = principal;
        IssueXsrfToken();
        return ApiMapper.ToUserDto(principal);
    }

    /// <summary>POST /api/auth/logout.</summary>
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
        IssueXsrfToken();
        return NoContent();
    }

    private void IssueXsrfToken()
    {
        var tokens = _antiforgery.GetAndStoreTokens(HttpContext);
        Response.Cookies.Append(XsrfCookieName, tokens.RequestToken!, new CookieOptions
        {
            HttpOnly = false,              // must be readable by the React app (it is not a session secret)
            SameSite = SameSiteMode.Strict,
            Secure = Request.IsHttps,
            Path = "/"
        });
    }
}
