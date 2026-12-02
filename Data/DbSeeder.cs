using Microsoft.AspNetCore.Identity;
using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Data;

/// <summary>
/// Prepares the MongoDB database on start-up (collections, validators, indexes)
/// and creates the first admin account when there is none
/// (values come from the "DefaultAdmin" section in appsettings.json).
/// </summary>
public static class DbSeeder
{
    public static async Task InitializeAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var ctx = scope.ServiceProvider.GetRequiredService<MongoDbContext>();
        var config = scope.ServiceProvider.GetRequiredService<IConfiguration>();

        await EnsureReplicaSetAsync(ctx);
        await MongoSchema.EnsureAsync(ctx);

        if (await ctx.AdminUsers.Find(FilterDefinition<AdminUser>.Empty).AnyAsync())
            return;

        var section = config.GetSection("DefaultAdmin");
        var admin = new AdminUser
        {
            Id = await ctx.NextIdAsync(ctx.AdminUsers),
            FullName = section["FullName"] ?? "Administrator",
            Username = section["Username"] ?? "admin",
            Email = section["Email"] ?? "admin@partyplot.local",
            IsActive = true,
            CreatedDate = DateTime.Now
        };

        var hasher = new PasswordHasher<AdminUser>();
        admin.PasswordHash = hasher.HashPassword(admin, section["Password"] ?? "Admin@123");

        try
        {
            await ctx.AdminUsers.InsertOneAsync(admin);
        }
        catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // Another app instance created the admin at the same moment.
        }
    }

    /// <summary>
    /// Booking saves use multi-document transactions (no double bookings), which need a replica set.
    /// MongoDB Atlas always is one; a plain local mongod is not.
    /// </summary>
    private static async Task EnsureReplicaSetAsync(MongoDbContext ctx)
    {
        var hello = await ctx.Database.RunCommandAsync<BsonDocument>(new BsonDocument("hello", 1));
        var isReplicaSet = hello.Contains("setName") || hello.GetValue("msg", "").AsString == "isdbgrid";
        if (!isReplicaSet)
            throw new InvalidOperationException(
                "MongoDB must run as a replica set (MongoDB Atlas always does). For a local server start mongod with " +
                "--replSet rs0 and run rs.initiate() once. Transactions are needed to prevent double bookings.");
    }
}
