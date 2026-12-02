using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Migrator;

// Party Plot Booking: SQL Server → MongoDB migration. See README.md in this folder.
// SQL Server is only read, never changed.

const string Usage = """
    Usage:
      PartyPlotBooking.Migrator <mode> [options]

    Modes (choose one):
      --dry-run         Check the SQL Server data and the MongoDB target; write nothing.
      --migrate         Check, create the MongoDB collections/indexes, copy all data, then validate.
      --validate-only   Compare MongoDB with SQL Server (counts, every field, totals, references).
      --schema-only     Create or update the MongoDB collections, validators and indexes only.

    Options:
      --sql "<connection string>"     SQL Server source   (or environment variable MIGRATOR_SQL)
      --mongo "<connection string>"   MongoDB target      (or environment variable MIGRATOR_MONGO)
      --database <name>               MongoDB database name (default: PartyPlotBooking)
      --batch-size <n>                Rows per batch (default: 500)
      --log-dir <folder>              Where to write migration-<time>.log (default: current folder)
      --force                         Migrate even if the MongoDB database already holds data not
                                      written by this tool (records with the same id are replaced)

    Exit code: 0 = success/PASS, 1 = checks failed/FAIL, 2 = wrong usage or connection problem.
    """;

var opts = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
for (var i = 0; i < args.Length; i++)
{
    var takesValue = args[i] is "--sql" or "--mongo" or "--database" or "--batch-size" or "--log-dir";
    opts[args[i]] = takesValue && i + 1 < args.Length ? args[++i] : null;
}

var modes = new[] { "--dry-run", "--migrate", "--validate-only", "--schema-only" }.Where(opts.ContainsKey).ToList();
if (modes.Count != 1 || opts.ContainsKey("--help") || opts.Keys.Any(k => !k.StartsWith("--")))
{
    Console.WriteLine(Usage);
    return 2;
}
var mode = modes[0];

var sqlConn = opts.GetValueOrDefault("--sql") ?? Environment.GetEnvironmentVariable("MIGRATOR_SQL");
var mongoConn = opts.GetValueOrDefault("--mongo") ?? Environment.GetEnvironmentVariable("MIGRATOR_MONGO");
var database = opts.GetValueOrDefault("--database") ?? "PartyPlotBooking";
var batchSize = int.TryParse(opts.GetValueOrDefault("--batch-size"), out var n) && n is > 0 and <= 10000 ? n : 500;
var force = opts.ContainsKey("--force");

if (string.IsNullOrWhiteSpace(mongoConn) || (mode != "--schema-only" && string.IsNullOrWhiteSpace(sqlConn)))
{
    Console.WriteLine("Missing connection string(s): pass --sql and --mongo, or set MIGRATOR_SQL and MIGRATOR_MONGO.\n");
    Console.WriteLine(Usage);
    return 2;
}

using var log = new MigrationLog(opts.GetValueOrDefault("--log-dir") ?? Directory.GetCurrentDirectory());
try
{
    var mongoUrl = new MongoUrl(mongoConn);
    var mongo = new MongoDbContext(new MongoClient(mongoUrl), database);
    log.Section($"Party Plot Booking migration {mode}");
    log.Info($"MongoDB target: {string.Join(",", mongoUrl.Servers.Select(sv => $"{sv.Host}:{sv.Port}"))} / database {database}");   // no password logged
    await mongo.Database.RunCommandAsync<BsonDocument>(new BsonDocument("ping", 1));
    log.Ok("Connected to MongoDB");

    if (mode == "--schema-only")
    {
        await MongoSchema.EnsureAsync(mongo);
        log.Ok("Collections, validators and indexes are up to date");
        return 0;
    }

    var sql = new SqlSource(sqlConn!);
    log.Info($"SQL Server source: {sql.Server} / database {sql.Database} (read-only)");
    await sql.DetectSchemaAsync();
    log.Ok("Connected to SQL Server");

    if (mode == "--validate-only")
        return await new Verifier(sql, mongo, log, batchSize).RunAsync() ? 0 : 1;

    var counts = await Preflight.RunAsync(sql, log);
    var targetOk = await CheckTargetAsync(mongo, log, force);

    if (mode == "--dry-run")
    {
        log.Section(log.Errors == 0 && targetOk
            ? $"DRY RUN OK — ready to migrate {counts.AdminUsers} admin user(s), {counts.Customers} customer(s), {counts.Bookings} booking(s). Nothing was written."
            : "DRY RUN FOUND PROBLEMS — fix the errors above before migrating. Nothing was written.");
        log.Info($"Log file: {log.FilePath}");
        return log.Errors == 0 && targetOk ? 0 : 1;
    }

    if (log.Errors > 0 || !targetOk)
    {
        log.Section("Migration NOT started: fix the errors above (nothing was written)");
        return 1;
    }

    log.Section("Preparing MongoDB collections, validators and indexes");
    await MongoSchema.EnsureAsync(mongo);
    log.Ok("Schema ready");

    var copier = new Copier(sql, mongo, log, batchSize);
    await copier.CopyAllAsync();
    await copier.WriteMetaAsync(counts);

    var passed = log.Errors == 0 && await new Verifier(sql, mongo, log, batchSize).RunAsync();
    log.Info($"Log file: {log.FilePath}");
    return passed ? 0 : 1;
}
catch (Exception ex) when (ex is MongoException or Microsoft.Data.SqlClient.SqlException or TimeoutException
                               or InvalidOperationException or InvalidDataException or MongoConfigurationException)
{
    log.Error($"{ex.GetType().Name}: {ex.Message}");
    log.Info($"Log file: {log.FilePath}");
    return 2;
}

// The target must be empty or filled earlier by this tool; otherwise records written by the app could be overwritten.
static async Task<bool> CheckTargetAsync(MongoDbContext mongo, MigrationLog log, bool force)
{
    log.Section("MongoDB target check");
    var existing = await mongo.AdminUsers.CountDocumentsAsync(FilterDefinition<PartyPlotBooking.Models.AdminUser>.Empty)
                   + await mongo.Customers.CountDocumentsAsync(FilterDefinition<PartyPlotBooking.Models.Customer>.Empty)
                   + await mongo.Bookings.CountDocumentsAsync(FilterDefinition<PartyPlotBooking.Models.Booking>.Empty);
    var previous = await mongo.Meta.Find(Builders<BsonDocument>.Filter.Eq("_id", "migration")).FirstOrDefaultAsync();

    var hello = await mongo.Database.RunCommandAsync<BsonDocument>(new BsonDocument("hello", 1));
    if (!hello.Contains("setName"))
        log.Warn("This MongoDB server is not a replica set. The migration works, but the app needs a replica set " +
                 "(MongoDB Atlas always is one) for its double-booking protection.");

    if (existing == 0)
    {
        log.Ok("Target database is empty");
        return true;
    }
    if (previous != null)
    {
        log.Info($"Target already holds {existing} document(s) from an earlier run ({previous.GetValue("migratedAt", "")}). " +
                 "Records are replaced by id, so nothing is duplicated.");
        return true;
    }
    if (force)
    {
        log.Warn($"Target holds {existing} document(s) not written by this tool; --force given, records with the same id will be replaced.");
        return true;
    }
    log.Error($"Target database already holds {existing} document(s) that were not written by this tool " +
              "(perhaps the app was started against it). Use an empty database, or add --force to replace records with the same id.");
    return false;
}
