using MongoDB.Bson;
using MongoDB.Bson.IO;
using MongoDB.Bson.Serialization;
using MongoDB.Bson.Serialization.Conventions;
using MongoDB.Bson.Serialization.Serializers;

namespace PartyPlotBooking.Data;

/// <summary>
/// How C# values are stored in MongoDB. Registered once, before the first database call
/// (see docs/MONGODB_MIGRATION_DESIGN.md, decisions D4, D6, D11).
/// Used by the web app and by the migration tool, so both write exactly the same documents.
/// </summary>
public static class MongoMapping
{
    private static readonly object Gate = new();
    private static bool _registered;

    public static void Register()
    {
        lock (Gate)
        {
            if (_registered) return;

            // camelCase field names, no field for null values, tolerate unknown fields, enums as text.
            var conventions = new ConventionPack
            {
                new CamelCaseElementNameConvention(),
                new IgnoreIfNullConvention(true),
                new IgnoreExtraElementsConvention(true),
                new EnumRepresentationConvention(BsonType.String),
            };
            ConventionRegistry.Register("PartyPlotBooking", conventions, t => t.Namespace?.StartsWith("PartyPlotBooking") == true);

            // D6: money is Decimal128 (exact), never double.
            BsonSerializer.TryRegisterSerializer(new DecimalSerializer(BsonType.Decimal128));
            BsonSerializer.TryRegisterSerializer(new NullableSerializer<decimal>(new DecimalSerializer(BsonType.Decimal128)));

            // D4: date/time values are stored as the same wall-clock reading the app uses (IST), not shifted to UTC.
            BsonSerializer.TryRegisterSerializer(WallClockDateTimeSerializer.Instance);
            BsonSerializer.TryRegisterSerializer(new NullableSerializer<DateTime>(WallClockDateTimeSerializer.Instance));

            _registered = true;
        }
    }

    /// <summary>
    /// "Now" as a BSON date in the same wall-clock form as every other stored date (design D4).
    /// Use this when writing raw BsonDocuments, which don't go through the registered DateTime serializer.
    /// </summary>
    public static BsonDateTime WallClockNow() =>
        new(BsonUtils.ToMillisecondsSinceEpoch(DateTime.SpecifyKind(DateTime.Now, DateTimeKind.Utc)));
}

/// <summary>
/// Stores a <see cref="DateTime"/> as its clock reading: 10 Jan 2027 07:57 is written as
/// 2027-01-10T07:57:00Z and read back as 10 Jan 2027 07:57 (Kind = Unspecified, like SQL Server's datetime2).
/// The default driver behaviour would convert local times to UTC and shift every booking by the server's offset.
/// BSON dates have millisecond precision, so ticks below one millisecond are dropped.
/// </summary>
public sealed class WallClockDateTimeSerializer : StructSerializerBase<DateTime>
{
    public static readonly WallClockDateTimeSerializer Instance = new();

    public override void Serialize(BsonSerializationContext context, BsonSerializationArgs args, DateTime value)
    {
        var asUtc = DateTime.SpecifyKind(value, DateTimeKind.Utc);
        context.Writer.WriteDateTime(BsonUtils.ToMillisecondsSinceEpoch(asUtc));
    }

    public override DateTime Deserialize(BsonDeserializationContext context, BsonDeserializationArgs args)
    {
        var reader = context.Reader;
        switch (reader.GetCurrentBsonType())
        {
            case BsonType.DateTime:
                var utc = BsonUtils.ToDateTimeFromMillisecondsSinceEpoch(reader.ReadDateTime());
                return DateTime.SpecifyKind(utc, DateTimeKind.Unspecified);
            case BsonType.String:
                return DateTime.Parse(reader.ReadString(), System.Globalization.CultureInfo.InvariantCulture);
            default:
                throw new FormatException($"Cannot read a date from BSON type {reader.GetCurrentBsonType()}.");
        }
    }
}
