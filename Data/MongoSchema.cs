using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Data;

/// <summary>
/// Creates or updates the collections, validators and indexes (replaces EF migrations).
/// Safe to run on every start: existing collections, data and indexes are kept.
/// See docs/MONGODB_MIGRATION_DESIGN.md §4.
/// </summary>
public static class MongoSchema
{
    public const int Version = 1;

    // ---- Validators: the SQL column types, lengths, NOT NULLs and CHECK constraints (decision D10) ----

    public static readonly BsonDocument AdminUsersValidator = BsonDocument.Parse("""
    { "$jsonSchema": { "bsonType": "object",
      "required": ["_id","fullName","username","email","passwordHash","isActive","createdDate"],
      "properties": {
        "_id": { "bsonType": "int" },
        "fullName": { "bsonType": "string", "minLength": 1, "maxLength": 100 },
        "username": { "bsonType": "string", "minLength": 1, "maxLength": 50 },
        "email": { "bsonType": "string", "minLength": 1, "maxLength": 100 },
        "passwordHash": { "bsonType": "string", "minLength": 1, "maxLength": 500 },
        "isActive": { "bsonType": "bool" },
        "createdDate": { "bsonType": "date" },
        "lastLoginDate": { "bsonType": "date" } } } }
    """);

    public static readonly BsonDocument CustomersValidator = BsonDocument.Parse("""
    { "$jsonSchema": { "bsonType": "object",
      "required": ["_id","customerName","mobileNumber","createdDate","rowVersion"],
      "properties": {
        "_id": { "bsonType": "int" },
        "customerName": { "bsonType": "string", "minLength": 1, "maxLength": 100 },
        "mobileNumber": { "bsonType": "string", "minLength": 1, "maxLength": 15 },
        "email": { "bsonType": "string", "maxLength": 100 },
        "address": { "bsonType": "string", "maxLength": 250 },
        "city": { "bsonType": "string", "maxLength": 50 },
        "createdDate": { "bsonType": "date" },
        "modifiedDate": { "bsonType": "date" },
        "rowVersion": { "bsonType": "int" } } } }
    """);

    public static readonly BsonDocument BookingsValidator = BsonDocument.Parse("""
    { "$and": [
      { "$jsonSchema": { "bsonType": "object",
        "required": ["_id","bookingNumber","customerId","eventName","startDateTime","endDateTime",
                     "totalAmount","advanceAmount","remainingAmount","status","createdDate"],
        "properties": {
          "_id": { "bsonType": "int" },
          "bookingNumber": { "bsonType": "string", "minLength": 1, "maxLength": 20 },
          "customerId": { "bsonType": "int" },
          "eventName": { "bsonType": "string", "minLength": 1, "maxLength": 100 },
          "startDateTime": { "bsonType": "date" },
          "endDateTime": { "bsonType": "date" },
          "totalAmount": { "bsonType": "decimal" },
          "advanceAmount": { "bsonType": "decimal" },
          "remainingAmount": { "bsonType": "decimal" },
          "status": { "enum": ["Pending","Confirmed","Completed","Cancelled"] },
          "notes": { "bsonType": "string", "maxLength": 500 },
          "createdDate": { "bsonType": "date" },
          "modifiedDate": { "bsonType": "date" } } } },
      { "$expr": { "$gt": ["$endDateTime", "$startDateTime"] } },
      { "$expr": { "$and": [
          { "$gte": ["$totalAmount", 0] }, { "$gte": ["$advanceAmount", 0] },
          { "$lte": ["$advanceAmount", "$totalAmount"] } ] } }
    ] }
    """);

    /// <summary>Creates anything missing and brings validators and indexes up to date.</summary>
    public static async Task EnsureAsync(MongoDbContext ctx, CancellationToken ct = default)
    {
        var db = ctx.Database;
        var existing = (await (await db.ListCollectionsAsync(cancellationToken: ct)).ToListAsync(ct))
            .ToDictionary(c => c["name"].AsString);

        await EnsureCollectionAsync(db, existing, MongoDbContext.AdminUsersName, AdminUsersValidator, caseInsensitive: true, ct);
        await EnsureCollectionAsync(db, existing, MongoDbContext.CustomersName, CustomersValidator, caseInsensitive: true, ct);
        await EnsureCollectionAsync(db, existing, MongoDbContext.BookingsName, BookingsValidator, caseInsensitive: true, ct);
        // Created up front: collections can't always be created inside a transaction.
        await EnsureCollectionAsync(db, existing, MongoDbContext.CountersName, null, caseInsensitive: false, ct);
        await EnsureCollectionAsync(db, existing, MongoDbContext.LocksName, null, caseInsensitive: false, ct);
        await EnsureCollectionAsync(db, existing, MongoDbContext.MetaName, null, caseInsensitive: false, ct);

        // Indexes inherit the collection's case-insensitive default collation (decision D9).
        await ctx.AdminUsers.Indexes.CreateManyAsync(new[]
        {
            Index(Builders<AdminUser>.IndexKeys.Ascending(a => a.Username), "ux_username", unique: true),
            Index(Builders<AdminUser>.IndexKeys.Ascending(a => a.Email), "ux_email", unique: true),
        }, ct);
        await ctx.Customers.Indexes.CreateManyAsync(new[]
        {
            Index(Builders<Customer>.IndexKeys.Ascending(c => c.MobileNumber), "ux_mobileNumber", unique: true),
            Index(Builders<Customer>.IndexKeys.Ascending(c => c.CustomerName), "ix_customerName"),
        }, ct);
        await ctx.Bookings.Indexes.CreateManyAsync(new[]
        {
            Index(Builders<Booking>.IndexKeys.Ascending(b => b.BookingNumber), "ux_bookingNumber", unique: true),
            Index(Builders<Booking>.IndexKeys.Ascending(b => b.CustomerId).Descending(b => b.StartDateTime), "ix_customerId_startDateTime"),
            Index(Builders<Booking>.IndexKeys.Ascending(b => b.StartDateTime).Ascending(b => b.EndDateTime).Ascending(b => b.Status), "ix_period_status"),
            Index(Builders<Booking>.IndexKeys.Descending(b => b.CreatedDate), "ix_createdDate"),
        }, ct);

        // The single document every booking save writes first (decision D7).
        await ctx.Locks.UpdateOneAsync(
            Builders<BsonDocument>.Filter.Eq("_id", "plot"),
            Builders<BsonDocument>.Update.SetOnInsert("v", 0),
            new UpdateOptions { IsUpsert = true }, ct);

        // Replaces __EFMigrationsHistory (decision D11).
        await ctx.Meta.UpdateOneAsync(
            Builders<BsonDocument>.Filter.Eq("_id", "schema"),
            Builders<BsonDocument>.Update.Set("version", Version).SetOnInsert("createdAt", MongoMapping.WallClockNow()),
            new UpdateOptions { IsUpsert = true }, ct);
    }

    private static CreateIndexModel<T> Index<T>(IndexKeysDefinition<T> keys, string name, bool unique = false) =>
        new(keys, new CreateIndexOptions { Name = name, Unique = unique });

    private static async Task EnsureCollectionAsync(IMongoDatabase db, Dictionary<string, BsonDocument> existing,
        string name, BsonDocument? validator, bool caseInsensitive, CancellationToken ct)
    {
        if (!existing.TryGetValue(name, out var info))
        {
            var create = new CreateCollectionOptions<BsonDocument>();
            if (caseInsensitive) create.Collation = MongoDbContext.CaseInsensitive;
            if (validator != null)
            {
                create.Validator = new BsonDocumentFilterDefinition<BsonDocument>(validator);
                create.ValidationLevel = DocumentValidationLevel.Strict;
                create.ValidationAction = DocumentValidationAction.Error;
            }
            try
            {
                await db.CreateCollectionAsync(name, create, ct);
            }
            catch (MongoCommandException ex) when (ex.CodeName == "NamespaceExists")
            {
                // Another instance created it at the same moment.
            }
            return;
        }

        // A collection created by hand without the case-insensitive collation would silently change
        // login, uniqueness and sorting rules, so refuse to start instead.
        var options = info.GetValue("options", new BsonDocument()).AsBsonDocument;
        var collation = options.GetValue("collation", BsonNull.Value);
        if (caseInsensitive && (collation.IsBsonNull || collation["strength"].ToInt32() != 2 || collation["locale"].AsString != "en"))
            throw new InvalidOperationException(
                $"MongoDB collection '{name}' exists without the case-insensitive collation {{ locale: 'en', strength: 2 }}. " +
                "It must be recreated by this app or the migration tool (it cannot be changed afterwards).");

        var current = options.GetValue("validator", BsonNull.Value);
        var upToDate = validator == null
            || (current.Equals(validator)
                && options.GetValue("validationLevel", "strict") == "strict"
                && options.GetValue("validationAction", "error") == "error");
        if (upToDate) return;

        try
        {
            await db.RunCommandAsync<BsonDocument>(new BsonDocument
            {
                { "collMod", name },
                { "validator", validator },
                { "validationLevel", "strict" },
                { "validationAction", "error" },
            }, cancellationToken: ct);
        }
        catch (MongoCommandException ex) when (ex.CodeName == "Unauthorized")
        {
            // The app's own database user only has readWrite, which can't change validators.
            throw new InvalidOperationException(
                $"The validation rules of MongoDB collection '{name}' are out of date and this database user may not " +
                "change them. Run the migration tool with an admin user (PartyPlotBooking.Migrator --schema-only) once.", ex);
        }
    }
}
