using MongoDB.Bson;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>Customer rules: search, normalising input, unique mobile number, delete guard.</summary>
public class CustomerService
{
    public const int PageSize = 10;
    private readonly MongoDbContext _ctx;

    public CustomerService(MongoDbContext ctx) => _ctx = ctx;

    private static FilterDefinitionBuilder<Customer> F => Builders<Customer>.Filter;

    public async Task<PaginatedList<CustomerListItem>> SearchAsync(string? search, int page)
    {
        var filter = F.Empty;
        if (!string.IsNullOrWhiteSpace(search))
        {
            var pattern = MongoQuery.Contains(search.Trim());
            filter = F.Or(F.Regex(c => c.CustomerName, pattern), F.Regex(c => c.MobileNumber, pattern));
        }

        var count = (int)await _ctx.Customers.CountDocumentsAsync(filter);
        page = PaginatedList<CustomerListItem>.ClampPage(page, count, PageSize);

        // One page, sorted by name (case-insensitive collation, like SQL Server), with each customer's
        // booking count looked up from "bookings" for this page only.
        var rows = await _ctx.Customers.Aggregate()
            .Match(filter)
            .Sort(Builders<Customer>.Sort.Ascending(c => c.CustomerName).Ascending(c => c.Id))
            .Skip((page - 1) * PageSize)
            .Limit(PageSize)
            .AppendStage<BsonDocument>(new BsonDocument("$lookup", new BsonDocument
            {
                { "from", MongoDbContext.BookingsName },
                { "localField", "_id" },
                { "foreignField", "customerId" },
                { "pipeline", new BsonArray { new BsonDocument("$count", "n") } },
                { "as", "bookingCount" },
            }))
            .ToListAsync();

        var items = rows.Select(r => new CustomerListItem
        {
            Id = r["_id"].ToInt32(),
            CustomerName = r["customerName"].AsString,
            MobileNumber = r["mobileNumber"].AsString,
            Email = r.GetValue("email", BsonNull.Value).IsBsonNull ? null : r["email"].AsString,
            City = r.GetValue("city", BsonNull.Value).IsBsonNull ? null : r["city"].AsString,
            CreatedDate = WallClock(r["createdDate"]),
            BookingCount = r["bookingCount"].AsBsonArray.Count == 0 ? 0 : r["bookingCount"][0]["n"].ToInt32()
        }).ToList();

        return new PaginatedList<CustomerListItem>(items, count, page, PageSize);
    }

    /// <summary>Customer with booking history, newest first.</summary>
    public async Task<Customer?> GetWithBookingsAsync(int id)
    {
        var customer = await _ctx.Customers.Find(c => c.Id == id).FirstOrDefaultAsync();
        if (customer == null) return null;
        customer.Bookings = await _ctx.Bookings.Find(b => b.CustomerId == id)
            .SortByDescending(b => b.StartDateTime).ThenByDescending(b => b.Id).ToListAsync();
        return customer;
    }

    public async Task<Customer?> FindAsync(int id) => await _ctx.Customers.Find(c => c.Id == id).FirstOrDefaultAsync();

    /// <summary>Dropdown items for the booking form: "Name (Mobile)", ordered by name.</summary>
    public async Task<List<LookupItem>> LookupAsync() =>
        (await _ctx.Customers.Find(F.Empty)
            .Sort(Builders<Customer>.Sort.Ascending(c => c.CustomerName).Ascending(c => c.Id))
            .Project(c => new { c.Id, c.CustomerName, c.MobileNumber })
            .ToListAsync())
        .Select(c => new LookupItem(c.Id, c.CustomerName + " (" + c.MobileNumber + ")"))
        .ToList();

    /// <summary>A date read from an aggregation result, as the app's wall-clock value (design D4).</summary>
    private static DateTime WallClock(BsonValue value) =>
        DateTime.SpecifyKind(value.ToUniversalTime(), DateTimeKind.Unspecified);

    /// <summary>
    /// Validates and saves a new customer. Only the editable fields of <paramref name="input"/> are used.
    /// <paramref name="annotationsValid"/> = result of the DataAnnotations check done by the caller;
    /// the duplicate-mobile check still runs so both kinds of message are shown together.
    /// </summary>
    public async Task<ServiceResult<Customer>> CreateAsync(Customer input, bool annotationsValid = true)
    {
        var customer = new Customer();
        CopyEditableFields(input, customer);
        Normalize(customer);

        var errors = new ValidationErrors();
        await CheckDuplicateMobileAsync(customer, errors);
        if (!errors.IsValid || !annotationsValid) return ServiceResult<Customer>.Invalid(errors);

        customer.CreatedDate = DateTime.Now;
        customer.Id = await _ctx.NextIdAsync(_ctx.Customers);
        try
        {
            await _ctx.Customers.InsertOneAsync(customer);
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            // Same mobile number saved by someone else a moment ago: the unique index caught it.
            await CheckDuplicateMobileAsync(customer, errors);
            if (errors.IsValid) errors.Add(nameof(Customer.MobileNumber), "This mobile number is already registered.");
            return ServiceResult<Customer>.Invalid(errors);
        }
        return ServiceResult<Customer>.Ok(customer, $"Customer \"{customer.CustomerName}\" added successfully.");
    }

    public async Task<ServiceResult<Customer>> UpdateAsync(int id, Customer input, bool annotationsValid = true)
    {
        var customer = await _ctx.Customers.Find(c => c.Id == id).FirstOrDefaultAsync();
        if (customer == null) return ServiceResult<Customer>.NotFound();

        var candidate = new Customer { Id = id };
        CopyEditableFields(input, candidate);
        Normalize(candidate);

        var errors = new ValidationErrors();
        await CheckDuplicateMobileAsync(candidate, errors);
        if (!errors.IsValid || !annotationsValid) return ServiceResult<Customer>.Invalid(errors);

        CopyEditableFields(candidate, customer);
        customer.ModifiedDate = DateTime.Now;
        // Only the editable fields change; rowVersion (used by booking saves) is left alone.
        var update = Builders<Customer>.Update
            .Set(c => c.CustomerName, customer.CustomerName)
            .Set(c => c.MobileNumber, customer.MobileNumber)
            .Set(c => c.ModifiedDate, customer.ModifiedDate);
        update = SetOrUnset(update, c => c.Email, customer.Email);
        update = SetOrUnset(update, c => c.Address, customer.Address);
        update = SetOrUnset(update, c => c.City, customer.City);
        try
        {
            var result = await _ctx.Customers.UpdateOneAsync(c => c.Id == id, update);
            if (result.MatchedCount == 0) return ServiceResult<Customer>.NotFound();
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            await CheckDuplicateMobileAsync(candidate, errors);
            if (errors.IsValid) errors.Add(nameof(Customer.MobileNumber), "This mobile number is already registered.");
            return ServiceResult<Customer>.Invalid(errors);
        }
        return ServiceResult<Customer>.Ok(customer, "Customer details updated successfully.");
    }

    /// <summary>
    /// Deletes a customer only when they have no bookings. Runs in a transaction: a booking saved for the
    /// same customer at the same moment conflicts with the delete, and the loser is re-run (design D8).
    /// </summary>
    public Task<ServiceResult<Customer>> DeleteAsync(int id) =>
        _ctx.InTransactionAsync(async session =>
        {
            var customer = await _ctx.Customers.Find(session, c => c.Id == id).FirstOrDefaultAsync();
            if (customer == null) return ServiceResult<Customer>.NotFound();

            var bookingCount = await _ctx.Bookings.CountDocumentsAsync(session, b => b.CustomerId == id);
            if (bookingCount > 0)
                return ServiceResult<Customer>.Conflict(
                    $"\"{customer.CustomerName}\" cannot be deleted because they have {bookingCount} booking(s). " +
                    "Customers with booking history are kept for your records.");

            await _ctx.Customers.DeleteOneAsync(session, c => c.Id == id);
            return ServiceResult<Customer>.Ok(customer, $"Customer \"{customer.CustomerName}\" deleted.");
        });

    /// <summary>Optional text field: stored when it has a value, removed from the document when empty (NULL in SQL).</summary>
    private static UpdateDefinition<Customer> SetOrUnset(UpdateDefinition<Customer> update,
        System.Linq.Expressions.Expression<Func<Customer, string?>> field, string? value) =>
        value == null ? update.Unset(new ExpressionFieldDefinition<Customer>(field)) : update.Set(field, value);

    /// <summary>Trims values, removes spaces from the mobile number and stores empty optional fields as null.</summary>
    public static void Normalize(Customer c)
    {
        c.CustomerName = c.CustomerName?.Trim() ?? string.Empty;
        c.MobileNumber = c.MobileNumber?.Replace(" ", "").Trim() ?? string.Empty;
        c.Email = string.IsNullOrWhiteSpace(c.Email) ? null : c.Email.Trim();
        c.Address = string.IsNullOrWhiteSpace(c.Address) ? null : c.Address.Trim();
        c.City = string.IsNullOrWhiteSpace(c.City) ? null : c.City.Trim();
    }

    private static void CopyEditableFields(Customer from, Customer to)
    {
        to.CustomerName = from.CustomerName;
        to.MobileNumber = from.MobileNumber;
        to.Email = from.Email;
        to.Address = from.Address;
        to.City = from.City;
    }

    private async Task CheckDuplicateMobileAsync(Customer c, ValidationErrors errors)
    {
        if (string.IsNullOrEmpty(c.MobileNumber)) return;

        // Equality uses the collection's case-insensitive collation, like SQL Server.
        var existing = await _ctx.Customers.Find(x => x.MobileNumber == c.MobileNumber && x.Id != c.Id).FirstOrDefaultAsync();

        if (existing != null)
            errors.Add(nameof(Customer.MobileNumber),
                $"This mobile number is already registered to \"{existing.CustomerName}\".");
    }
}

public record LookupItem(int Id, string Text);
