using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection.Repositories;
using MongoDB.Bson;
using MongoDB.Driver;

namespace PartyPlotBooking.Data;

/// <summary>
/// Keeps ASP.NET Core's data-protection keys (which sign the login and CSRF cookies) in MongoDB.
/// Hosted containers lose their files on every restart; without this, every restart would log everyone out.
/// The keys are only usable by this app's code and are stored in the "dataProtectionKeys" collection.
/// </summary>
public sealed class MongoXmlRepository : IXmlRepository
{
    public const string CollectionName = "dataProtectionKeys";
    private readonly IMongoCollection<BsonDocument> _keys;

    public MongoXmlRepository(MongoDbContext ctx) =>
        _keys = ctx.Database.GetCollection<BsonDocument>(CollectionName);

    public IReadOnlyCollection<XElement> GetAllElements() =>
        _keys.Find(FilterDefinition<BsonDocument>.Empty).ToList()
            .Select(d => XElement.Parse(d["xml"].AsString))
            .ToList();

    public void StoreElement(XElement element, string friendlyName) =>
        _keys.ReplaceOne(
            Builders<BsonDocument>.Filter.Eq("_id", friendlyName),
            new BsonDocument { { "_id", friendlyName }, { "xml", element.ToString(SaveOptions.DisableFormatting) } },
            new ReplaceOptions { IsUpsert = true });
}
