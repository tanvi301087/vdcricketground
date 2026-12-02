using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Models;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;
using Xunit;

namespace PartyPlotBooking.Tests;

/// <summary>Runs only when MONGO_TEST_URL points to a MongoDB replica set.</summary>
public sealed class MongoFactAttribute : FactAttribute
{
    public MongoFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MONGO_TEST_URL")))
            Skip = "Set MONGO_TEST_URL to a MongoDB replica set to run these tests.";
    }
}

/// <summary>
/// Behaviour that the MongoDB version must keep from the SQL Server version, especially under
/// concurrency (design D7, D8) and SQL Server's case-insensitive rules (D9). Each test gets its own database.
/// </summary>
public sealed class MongoServiceTests : IAsyncLifetime
{
    private readonly MongoDbContext _ctx;
    private readonly IServiceProvider _services;

    public MongoServiceTests()
    {
        var url = Environment.GetEnvironmentVariable("MONGO_TEST_URL") ?? "mongodb://localhost:27017/?replicaSet=rs0";
        _ctx = new MongoDbContext(new MongoClient(url), "PartyPlotTest_" + Guid.NewGuid().ToString("N")[..12]);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["DefaultAdmin:Username"] = "admin",
            ["DefaultAdmin:Email"] = "admin@partyplot.local",
            ["DefaultAdmin:Password"] = "Admin@123",
        }).Build();
        _services = new ServiceCollection()
            .AddSingleton<IConfiguration>(config)
            .AddSingleton(_ctx)
            .AddScoped<BookingService>().AddScoped<CustomerService>().AddScoped<AuthService>()
            .BuildServiceProvider();
    }

    public async Task InitializeAsync()
    {
        if (Environment.GetEnvironmentVariable("MONGO_TEST_URL") != null)
            await DbSeeder.InitializeAsync(_services);
    }

    public async Task DisposeAsync()
    {
        if (Environment.GetEnvironmentVariable("MONGO_TEST_URL") != null)
            await _ctx.Client.DropDatabaseAsync(_ctx.Database.DatabaseNamespace.DatabaseName);
    }

    private BookingService Bookings => new(_ctx);
    private CustomerService Customers => new(_ctx);

    private async Task<Customer> NewCustomerAsync(string name = "Test Customer", string? mobile = null)
    {
        var result = await Customers.CreateAsync(new Customer
        {
            CustomerName = name,
            MobileNumber = mobile ?? "9" + Random.Shared.NextInt64(100_000_000, 999_999_999)
        });
        Assert.Equal(ResultStatus.Ok, result.Status);
        return result.Value!;
    }

    private static BookingFormViewModel Form(int customerId, DateTime day, int startHour, int endHour, decimal total = 10000) => new()
    {
        CustomerId = customerId,
        EventName = "Test event",
        StartDate = day,
        StartTime = TimeSpan.FromHours(startHour),
        EndDate = day,
        EndTime = TimeSpan.FromHours(endHour),
        TotalAmount = total,
        AdvanceAmount = 0,
        Status = BookingStatus.Confirmed
    };

    private static DateTime FutureDay(int days = 30) => DateTime.Today.AddDays(days);

    // ---------------- D7: no double bookings, even when saves happen at the same moment ----------------

    [MongoFact]
    public async Task Simultaneous_overlapping_bookings_only_one_succeeds()
    {
        // Different customers (two admins booking for two clients), so only the plot lock can stop the clash.
        var customers = new List<Customer>();
        for (var i = 0; i < 12; i++) customers.Add(await NewCustomerAsync("Client " + i));
        var day = FutureDay();

        var results = await Task.WhenAll(customers.Select((c, i) =>
            Task.Run(() => Bookings.SaveAsync(Form(c.Id, day, 10 + i % 3, 16), null, annotationsValid: true))));

        Assert.Single(results, r => r.Status == ResultStatus.Ok);
        Assert.All(results.Where(r => r.Status != ResultStatus.Ok), r =>
        {
            Assert.Equal(ResultStatus.Invalid, r.Status);
            Assert.Contains(r.Errors!.Items[string.Empty], m => m.StartsWith("Not available: the party plot is already booked"));
        });
        Assert.Equal(1, await _ctx.Bookings.CountDocumentsAsync(FilterDefinition<Booking>.Empty));
    }

    [MongoFact]
    public async Task Simultaneous_edits_moving_bookings_into_the_same_slot_only_one_succeeds()
    {
        // Edits take no new id or number, so the shared "plot" lock is the only thing that serialises them.
        var day = FutureDay();
        var originals = new List<Booking>();
        for (var i = 0; i < 8; i++)
        {
            var customer = await NewCustomerAsync("Mover " + i);
            originals.Add((await Bookings.SaveAsync(Form(customer.Id, FutureDay(60 + i), 10, 12), null, true)).Value!);
        }

        var results = await Task.WhenAll(originals.Select(b =>
        {
            var form = Form(b.CustomerId, day, 10, 16);
            form.Id = b.Id;
            return Task.Run(() => Bookings.SaveAsync(form, b.Id, annotationsValid: true));
        }));

        Assert.Single(results, r => r.Status == ResultStatus.Ok);
        var inSlot = await _ctx.Bookings.CountDocumentsAsync(MongoQuery.Overlapping(day.AddHours(10), day.AddHours(16)));
        Assert.Equal(1, inSlot);
    }

    [MongoFact]
    public async Task Simultaneous_non_overlapping_bookings_all_succeed_with_unique_numbers()
    {
        var customer = await NewCustomerAsync();
        var results = await Task.WhenAll(Enumerable.Range(0, 10).Select(i =>
            Task.Run(() => Bookings.SaveAsync(Form(customer.Id, FutureDay(10 + i), 10, 12), null, annotationsValid: true))));

        Assert.All(results, r => Assert.Equal(ResultStatus.Ok, r.Status));
        var numbers = results.Select(r => r.Value!.BookingNumber).ToList();
        Assert.Equal(10, numbers.Distinct().Count());
        Assert.Equal(Enumerable.Range(1, 10).Select(n => $"PPB-{DateTime.Now.Year}-{n:D4}"), numbers.Order());
        Assert.Equal(Enumerable.Range(1, 10), results.Select(r => r.Value!.Id).Order());
    }

    [MongoFact]
    public async Task Back_to_back_bookings_are_allowed_and_cancelled_ones_free_the_slot()
    {
        var customer = await NewCustomerAsync();
        var day = FutureDay();
        var first = await Bookings.SaveAsync(Form(customer.Id, day, 10, 14), null, true);
        var second = await Bookings.SaveAsync(Form(customer.Id, day, 14, 18), null, true);
        Assert.Equal(ResultStatus.Ok, second.Status);

        var clash = await Bookings.SaveAsync(Form(customer.Id, day, 12, 13), null, true);
        Assert.Equal(ResultStatus.Invalid, clash.Status);

        Assert.Equal(ResultStatus.Ok, (await Bookings.CancelAsync(first.Value!.Id, "client asked")).Status);
        Assert.Equal(ResultStatus.Ok, (await Bookings.SaveAsync(Form(customer.Id, day, 12, 13), null, true)).Status);

        var cancelled = await Bookings.GetAsync(first.Value.Id);
        Assert.Equal(BookingStatus.Cancelled, cancelled!.Status);
        Assert.Matches(@"^\[Cancelled on .+\] Reason: client asked$", cancelled.Notes);
        Assert.Equal(ResultStatus.Conflict, (await Bookings.SaveAsync(Form(customer.Id, day, 8, 9), first.Value.Id, true)).Status);
    }

    // ---------------- D8: a customer delete and a new booking at the same moment ----------------

    [MongoFact]
    public async Task Deleting_a_customer_while_booking_never_leaves_an_orphan_booking()
    {
        for (var i = 0; i < 15; i++)
        {
            var customer = await NewCustomerAsync("Race " + i);
            var save = Task.Run(() => Bookings.SaveAsync(Form(customer.Id, FutureDay(40 + i), 10, 12), null, true));
            var delete = Task.Run(() => Customers.DeleteAsync(customer.Id));
            await Task.WhenAll(save, delete);

            var customerExists = await _ctx.Customers.Find(c => c.Id == customer.Id).AnyAsync();
            var bookingExists = await _ctx.Bookings.Find(b => b.CustomerId == customer.Id).AnyAsync();
            Assert.True(customerExists || !bookingExists, $"Round {i}: booking exists for deleted customer {customer.Id}");
            Assert.True(save.Result.Status == ResultStatus.Ok ? customerExists : !bookingExists);
        }
    }

    [MongoFact]
    public async Task Customer_with_bookings_cannot_be_deleted()
    {
        var customer = await NewCustomerAsync("Kept Customer");
        await Bookings.SaveAsync(Form(customer.Id, FutureDay(), 10, 12), null, true);
        var result = await Customers.DeleteAsync(customer.Id);
        Assert.Equal(ResultStatus.Conflict, result.Status);
        Assert.Contains("cannot be deleted because they have 1 booking(s)", result.Message);
    }

    // ---------------- D9: SQL Server's case-insensitive rules ----------------

    [MongoFact]
    public async Task Login_ignores_case_of_username_and_email()
    {
        var auth = new AuthService(_ctx);
        Assert.NotNull(await auth.AuthenticateAsync("ADMIN", "Admin@123"));
        Assert.NotNull(await auth.AuthenticateAsync("Admin@PartyPlot.Local", "Admin@123"));
        Assert.Null(await auth.AuthenticateAsync("admin", "admin@123"));
        var admin = await _ctx.AdminUsers.Find(a => a.Username == "admin").FirstAsync();
        Assert.NotNull(admin.LastLoginDate);
    }

    [MongoFact]
    public async Task Usernames_differing_only_in_case_are_duplicates()
    {
        var ex = await Assert.ThrowsAsync<MongoWriteException>(() => _ctx.AdminUsers.InsertOneAsync(new AdminUser
        {
            Id = 99, FullName = "Copy", Username = "ADMIN", Email = "other@x.com", PasswordHash = "x", IsActive = true, CreatedDate = DateTime.Now
        }));
        Assert.Equal(ServerErrorCategory.DuplicateKey, ex.WriteError.Category);
    }

    [MongoFact]
    public async Task Same_mobile_number_saved_twice_at_the_same_moment_gives_the_friendly_message()
    {
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(i =>
            Task.Run(() => Customers.CreateAsync(new Customer { CustomerName = "Twin " + i, MobileNumber = "9000011111" }))));
        Assert.Single(results, r => r.Status == ResultStatus.Ok);
        Assert.All(results.Where(r => r.Status != ResultStatus.Ok), r =>
            Assert.StartsWith("This mobile number is already registered", r.Errors!.Items[nameof(Customer.MobileNumber)][0]));
    }

    [MongoFact]
    public async Task Search_ignores_case_and_treats_special_characters_literally()
    {
        await NewCustomerAsync("A+B (Caterers) [Test]");
        await NewCustomerAsync("Abc Decorators");
        Assert.Single(await Customers.SearchAsync("+b (cat", 1));
        Assert.Single(await Customers.SearchAsync("[TEST]", 1));
        Assert.Equal(2, (await Customers.SearchAsync("a", 1)).Count);
        Assert.Empty(await Customers.SearchAsync(".*", 1));
        var page = await Customers.SearchAsync(null, 1);
        Assert.Equal(new[] { "A+B (Caterers) [Test]", "Abc Decorators" }, page.Select(c => c.CustomerName));
    }

    // ---------------- D4, D5, D6, D10: storage rules ----------------

    [MongoFact]
    public async Task Times_are_stored_as_the_same_clock_reading_and_money_as_decimal128()
    {
        var customer = await NewCustomerAsync();
        var day = FutureDay();
        var saved = (await Bookings.SaveAsync(Form(customer.Id, day, 10, 23, total: 12345.67m), null, true)).Value!;

        var raw = await _ctx.Database.GetCollection<BsonDocument>(MongoDbContext.BookingsName)
            .Find(new BsonDocument("_id", saved.Id)).FirstAsync();
        Assert.Equal(day.AddHours(10).ToString("yyyy-MM-ddTHH:mm"), raw["startDateTime"].ToUniversalTime().ToString("yyyy-MM-ddTHH:mm"));
        Assert.Equal(BsonType.Decimal128, raw["totalAmount"].BsonType);
        Assert.Equal("Confirmed", raw["status"].AsString);
        Assert.False(raw.Contains("notes"));   // NULL is stored as a missing field

        var loaded = await Bookings.GetAsync(saved.Id);
        Assert.Equal(day.AddHours(10), loaded!.StartDateTime);
        Assert.Equal(DateTimeKind.Unspecified, loaded.StartDateTime.Kind);
        Assert.Equal(12345.67m, loaded.TotalAmount);
        Assert.Equal(12345.67m, loaded.RemainingAmount);
        Assert.Equal(customer.CustomerName, loaded.Customer!.CustomerName);
    }

    [MongoFact]
    public async Task New_ids_continue_after_migrated_ids_including_gaps()
    {
        // As if migrated: customers 1 and 4 exist (2 and 3 were deleted in SQL Server), no counter yet.
        await _ctx.Customers.InsertManyAsync(new[]
        {
            new Customer { Id = 1, CustomerName = "One", MobileNumber = "9000000001", CreatedDate = DateTime.Now },
            new Customer { Id = 4, CustomerName = "Four", MobileNumber = "9000000004", CreatedDate = DateTime.Now },
        });
        var created = await NewCustomerAsync("Five");
        Assert.Equal(5, created.Id);
    }

    [MongoFact]
    public async Task Database_rules_reject_invalid_bookings_even_without_the_app_checks()
    {
        var customer = await NewCustomerAsync();
        var bad = new Booking
        {
            Id = 500, BookingNumber = "PPB-2099-0001", CustomerId = customer.Id, EventName = "Bad",
            StartDateTime = FutureDay().AddHours(10), EndDateTime = FutureDay().AddHours(12),
            TotalAmount = 1000, AdvanceAmount = 2000, RemainingAmount = -1000,   // advance > total
            Status = BookingStatus.Confirmed, CreatedDate = DateTime.Now
        };
        var ex = await Assert.ThrowsAsync<MongoWriteException>(() => _ctx.Bookings.InsertOneAsync(bad));
        Assert.Equal(121, ex.WriteError.Code);   // DocumentValidationFailure, like CK_Bookings_Amounts

        bad.AdvanceAmount = 0;
        bad.EndDateTime = bad.StartDateTime;      // end not after start, like CK_Bookings_Time
        ex = await Assert.ThrowsAsync<MongoWriteException>(() => _ctx.Bookings.InsertOneAsync(bad));
        Assert.Equal(121, ex.WriteError.Code);
    }

    [MongoFact]
    public async Task Schema_setup_is_safe_to_run_again()
    {
        await MongoSchema.EnsureAsync(_ctx);
        await MongoSchema.EnsureAsync(_ctx);
        var info = await (await _ctx.Database.ListCollectionsAsync(new ListCollectionsOptions
        {
            Filter = new BsonDocument("name", MongoDbContext.BookingsName)
        })).FirstAsync();
        Assert.Equal(2, info["options"]["collation"]["strength"].ToInt32());
        Assert.Equal(1, await _ctx.AdminUsers.CountDocumentsAsync(FilterDefinition<AdminUser>.Empty));
    }
}
