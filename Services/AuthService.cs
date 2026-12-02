using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Services;

/// <summary>Admin credential check and the claims stored in the authentication cookie.</summary>
public class AuthService
{
    /// <summary>Same message for an unknown user or a wrong password (does not reveal which one).</summary>
    public const string InvalidLoginMessage = "Invalid username/email or password.";

    private readonly MongoDbContext _ctx;
    private readonly PasswordHasher<AdminUser> _hasher = new();

    public AuthService(MongoDbContext ctx) => _ctx = ctx;

    /// <summary>
    /// Returns the active admin matching the username or email and password, or null.
    /// Re-hashes the password when the hashing algorithm was upgraded and records the login time.
    /// </summary>
    public async Task<AdminUser?> AuthenticateAsync(string userNameOrEmail, string password)
    {
        var login = userNameOrEmail.Trim();
        // Username/email match ignores case: the collection's default collation is case-insensitive, like SQL Server.
        var admin = await _ctx.AdminUsers
            .Find(a => a.IsActive && (a.Username == login || a.Email == login))
            .FirstOrDefaultAsync();

        var result = admin == null
            ? PasswordVerificationResult.Failed
            : _hasher.VerifyHashedPassword(admin, admin.PasswordHash, password);

        if (admin == null || result == PasswordVerificationResult.Failed)
            return null;

        if (result == PasswordVerificationResult.SuccessRehashNeeded)
            admin.PasswordHash = _hasher.HashPassword(admin, password);

        admin.LastLoginDate = DateTime.Now;
        await _ctx.AdminUsers.UpdateOneAsync(a => a.Id == admin.Id, Builders<AdminUser>.Update
            .Set(a => a.LastLoginDate, admin.LastLoginDate)
            .Set(a => a.PasswordHash, admin.PasswordHash));
        return admin;
    }

    public static ClaimsPrincipal CreatePrincipal(AdminUser admin)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, admin.Id.ToString()),
            new(ClaimTypes.Name, admin.FullName),
            new(ClaimTypes.Email, admin.Email),
            new("Username", admin.Username),
            new(ClaimTypes.Role, "Admin")
        };
        return new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme));
    }
}
