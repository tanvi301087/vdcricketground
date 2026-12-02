using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Api;
using PartyPlotBooking.Models;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Controllers.Api;

[Route("api/customers")]
public class CustomersApiController : ApiControllerBase
{
    private readonly CustomerService _customers;

    public CustomersApiController(CustomerService customers) => _customers = customers;

    /// <summary>GET /api/customers?search=&amp;page=: paged list, 10 per page, ordered by name.</summary>
    [HttpGet]
    public async Task<PagedResult<CustomerListItem>> List(string? search, int page = 1) =>
        ApiMapper.ToPaged(await _customers.SearchAsync(search, page), c => c);

    /// <summary>GET /api/customers/lookup: dropdown items for the booking form.</summary>
    [HttpGet("lookup")]
    public Task<List<LookupItem>> Lookup() => _customers.LookupAsync();

    /// <summary>GET /api/customers/5: customer with booking history and totals.</summary>
    [HttpGet("{id:int}")]
    public async Task<ActionResult<CustomerDetailsDto>> Get(int id)
    {
        var customer = await _customers.GetWithBookingsAsync(id);
        if (customer == null) return FromFailure(ServiceResult<Customer>.NotFound());
        return ApiMapper.ToDetailsDto(customer);
    }

    [HttpPost]
    public async Task<ActionResult<CommandResponse<CustomerDto>>> Create(Customer input)
    {
        var result = await _customers.CreateAsync(input, ModelState.IsValid);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<CustomerDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    [HttpPut("{id:int}")]
    public async Task<ActionResult<CommandResponse<CustomerDto>>> Update(int id, Customer input)
    {
        var result = await _customers.UpdateAsync(id, input, ModelState.IsValid);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<CustomerDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    /// <summary>DELETE /api/customers/5: 409 when the customer has bookings.</summary>
    [HttpDelete("{id:int}")]
    public async Task<ActionResult<CommandResponse<CustomerDto>>> Delete(int id)
    {
        var result = await _customers.DeleteAsync(id);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<CustomerDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }
}
