using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Data;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>Customer rules: search, normalising input, unique mobile number, delete guard.</summary>
public class CustomerService
{
    public const int PageSize = 10;
    private readonly AppDbContext _db;

    public CustomerService(AppDbContext db) => _db = db;

    public Task<PaginatedList<CustomerListItem>> SearchAsync(string? search, int page)
    {
        var query = _db.Customers.AsNoTracking();

        if (!string.IsNullOrWhiteSpace(search))
        {
            var s = search.Trim();
            query = query.Where(c => c.CustomerName.Contains(s) || c.MobileNumber.Contains(s));
        }

        var rows = query
            .OrderBy(c => c.CustomerName)
            .Select(c => new CustomerListItem
            {
                Id = c.Id,
                CustomerName = c.CustomerName,
                MobileNumber = c.MobileNumber,
                Email = c.Email,
                City = c.City,
                CreatedDate = c.CreatedDate,
                BookingCount = c.Bookings.Count
            });

        return PaginatedList<CustomerListItem>.CreateAsync(rows, page, PageSize);
    }

    /// <summary>Customer with booking history, newest first.</summary>
    public Task<Customer?> GetWithBookingsAsync(int id) =>
        _db.Customers
            .AsNoTracking()
            .Include(c => c.Bookings.OrderByDescending(b => b.StartDateTime))
            .FirstOrDefaultAsync(c => c.Id == id);

    public Task<Customer?> FindAsync(int id) => _db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id);

    /// <summary>Dropdown items for the booking form: "Name (Mobile)", ordered by name.</summary>
    public Task<List<LookupItem>> LookupAsync() =>
        _db.Customers.AsNoTracking()
            .OrderBy(c => c.CustomerName)
            .Select(c => new LookupItem(c.Id, c.CustomerName + " (" + c.MobileNumber + ")"))
            .ToListAsync();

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
        _db.Customers.Add(customer);
        await _db.SaveChangesAsync();
        return ServiceResult<Customer>.Ok(customer, $"Customer \"{customer.CustomerName}\" added successfully.");
    }

    public async Task<ServiceResult<Customer>> UpdateAsync(int id, Customer input, bool annotationsValid = true)
    {
        var customer = await _db.Customers.FindAsync(id);
        if (customer == null) return ServiceResult<Customer>.NotFound();

        var candidate = new Customer { Id = id };
        CopyEditableFields(input, candidate);
        Normalize(candidate);

        var errors = new ValidationErrors();
        await CheckDuplicateMobileAsync(candidate, errors);
        if (!errors.IsValid || !annotationsValid) return ServiceResult<Customer>.Invalid(errors);

        CopyEditableFields(candidate, customer);
        customer.ModifiedDate = DateTime.Now;
        await _db.SaveChangesAsync();
        return ServiceResult<Customer>.Ok(customer, "Customer details updated successfully.");
    }

    /// <summary>Deletes a customer only when they have no bookings.</summary>
    public async Task<ServiceResult<Customer>> DeleteAsync(int id)
    {
        var customer = await _db.Customers.FindAsync(id);
        if (customer == null) return ServiceResult<Customer>.NotFound();

        var bookingCount = await _db.Bookings.CountAsync(b => b.CustomerId == id);
        if (bookingCount > 0)
            return ServiceResult<Customer>.Conflict(
                $"\"{customer.CustomerName}\" cannot be deleted because they have {bookingCount} booking(s). " +
                "Customers with booking history are kept for your records.");

        _db.Customers.Remove(customer);
        await _db.SaveChangesAsync();
        return ServiceResult<Customer>.Ok(customer, $"Customer \"{customer.CustomerName}\" deleted.");
    }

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

        var existing = await _db.Customers.AsNoTracking()
            .FirstOrDefaultAsync(x => x.MobileNumber == c.MobileNumber && x.Id != c.Id);

        if (existing != null)
            errors.Add(nameof(Customer.MobileNumber),
                $"This mobile number is already registered to \"{existing.CustomerName}\".");
    }
}

public record LookupItem(int Id, string Text);
