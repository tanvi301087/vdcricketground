using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Authorization;
using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Data;
using PartyPlotBooking.Services;

var builder = WebApplication.CreateBuilder(args);

// Database
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection")));

// Business logic (used by the API controllers)
builder.Services.AddScoped<AuthService>();
builder.Services.AddScoped<BookingService>();
builder.Services.AddScoped<CustomerService>();
builder.Services.AddScoped<CalendarService>();
builder.Services.AddScoped<DashboardService>();
builder.Services.AddScoped<ReportService>();

// Simple, secure cookie authentication for admins (unchanged by the React migration)
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.LoginPath = "/login";
        options.AccessDeniedPath = "/login";
        options.ExpireTimeSpan = TimeSpan.FromHours(8);
        options.SlidingExpiration = true;
        options.Cookie.Name = "PartyPlot.Auth";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;

        // The React app calls /api/*: answer 401/403 instead of redirecting to a login page.
        options.Events.OnRedirectToLogin = ctx => RedirectOrStatus(ctx, StatusCodes.Status401Unauthorized);
        options.Events.OnRedirectToAccessDenied = ctx => RedirectOrStatus(ctx, StatusCodes.Status403Forbidden);
    });

// CSRF: the React app sends the token from the XSRF-TOKEN cookie in this header.
builder.Services.AddAntiforgery(options => options.HeaderName = "X-XSRF-TOKEN");

// Return all validation messages (DataAnnotations + business rules) together, as the old pages did,
// instead of the automatic 400 that stops at the DataAnnotations.
builder.Services.Configure<ApiBehaviorOptions>(options => options.SuppressModelStateInvalidFilter = true);
builder.Services.AddProblemDetails();

// AddControllersWithViews (not AddControllers): there are no views any more, but the global
// AutoValidateAntiforgeryToken filter below needs the services that only this call registers.
builder.Services.AddControllersWithViews(options =>
{
    // Every API endpoint requires a logged-in Admin unless marked [AllowAnonymous].
    var adminOnly = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .RequireRole("Admin")
        .Build();
    options.Filters.Add(new AuthorizeFilter(adminOnly));

    // Protect every POST/PUT/DELETE against CSRF.
    options.Filters.Add(new AutoValidateAntiforgeryTokenAttribute());
})
.AddJsonOptions(options =>
    // Booking status and calendar day state travel as text ("Confirmed"), like in the database.
    options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));

var app = builder.Build();

// Create/upgrade the database and the default admin account.
await DbSeeder.InitializeAsync(app.Services);

// Unhandled errors become a JSON ProblemDetails response (no stack traces outside Development).
app.UseExceptionHandler();
if (!app.Environment.IsDevelopment())
    app.UseHsts();

app.UseHttpsRedirection();

// The React build lives in wwwroot. Vite puts content hashes in file names under /assets,
// so those can be cached for a year; index.html must always be re-checked.
app.UseDefaultFiles();
// The installable-app manifest must be served with its own content type.
var contentTypes = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
contentTypes.Mappings[".webmanifest"] = "application/manifest+json";

app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = contentTypes,
    // sw.js, index.html and manifest.webmanifest fall under "no-cache" below, so updates are seen.
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers.CacheControl =
            ctx.Context.Request.Path.StartsWithSegments("/assets")
                ? "public, max-age=31536000, immutable"
                : "no-cache";
    }
});

app.UseRouting();

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

// Unknown /api/... paths are a 404 (JSON), not the React page.
app.MapFallback("/api/{**rest}", () => Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found"));

// Every other URL (/bookings/5, /calendar?…) is a React route: serve index.html, never cached.
app.MapFallbackToFile("index.html", new StaticFileOptions
{
    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache"
});

app.Run();

static Task RedirectOrStatus(RedirectContext<CookieAuthenticationOptions> ctx, int status)
{
    if (ctx.Request.Path.StartsWithSegments("/api"))
        ctx.Response.StatusCode = status;
    else
        ctx.Response.Redirect(ctx.RedirectUri);
    return Task.CompletedTask;
}
