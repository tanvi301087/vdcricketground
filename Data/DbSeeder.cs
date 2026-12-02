using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Data;

/// <summary>
/// Applies pending migrations and creates the first admin account
/// (values come from the "DefaultAdmin" section in appsettings.json).
/// </summary>
public static class DbSeeder
{
    public static async Task InitializeAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var config = scope.ServiceProvider.GetRequiredService<IConfiguration>();

        await db.Database.MigrateAsync();

        if (await db.AdminUsers.AnyAsync())
            return;

        var section = config.GetSection("DefaultAdmin");
        var admin = new AdminUser
        {
            FullName = section["FullName"] ?? "Administrator",
            Username = section["Username"] ?? "admin",
            Email = section["Email"] ?? "admin@partyplot.local",
            IsActive = true,
            CreatedDate = DateTime.Now
        };

        var hasher = new PasswordHasher<AdminUser>();
        admin.PasswordHash = hasher.HashPassword(admin, section["Password"] ?? "Admin@123");

        db.AdminUsers.Add(admin);
        await db.SaveChangesAsync();
    }
}
