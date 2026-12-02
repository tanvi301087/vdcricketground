using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Api;
using PartyPlotBooking.Models;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Controllers.Api;

[Route("api/bookings")]
public class BookingsApiController : ApiControllerBase
{
    private readonly BookingService _bookings;

    public BookingsApiController(BookingService bookings) => _bookings = bookings;

    /// <summary>GET /api/bookings?search=&amp;date=&amp;status=&amp;page=</summary>
    [HttpGet]
    public async Task<PagedResult<BookingDto>> List(string? search, DateTime? date, BookingStatus? status, int page = 1) =>
        ApiMapper.ToPaged(await _bookings.SearchAsync(search, date, status, page), b => ApiMapper.ToDto(b));

    /// <summary>GET /api/bookings/5: booking plus other bookings on the same day(s).</summary>
    [HttpGet("{id:int}")]
    public async Task<ActionResult<BookingDetailsDto>> Get(int id)
    {
        var booking = await _bookings.GetAsync(id);
        if (booking == null) return FromFailure(ServiceResult<Booking>.NotFound());
        return new BookingDetailsDto(ApiMapper.ToDto(booking), ApiMapper.ToDtos(await _bookings.GetSameDayBookingsAsync(booking)));
    }

    /// <summary>POST /api/bookings: 400 with field errors and form-level conflict messages.</summary>
    [HttpPost]
    public async Task<ActionResult<CommandResponse<BookingDto>>> Create(BookingFormViewModel model)
    {
        var result = await _bookings.SaveAsync(model, null, ModelState.IsValid);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<BookingDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    /// <summary>PUT /api/bookings/5: 409 when the booking is cancelled.</summary>
    [HttpPut("{id:int}")]
    public async Task<ActionResult<CommandResponse<BookingDto>>> Update(int id, BookingFormViewModel model)
    {
        model.Id = id;
        var result = await _bookings.SaveAsync(model, id, ModelState.IsValid);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<BookingDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    public record CancelRequest(string? Reason);

    /// <summary>POST /api/bookings/5/cancel { reason }</summary>
    [HttpPost("{id:int}/cancel")]
    public async Task<ActionResult<CommandResponse<BookingDto>>> Cancel(int id, CancelRequest? request)
    {
        var result = await _bookings.CancelAsync(id, request?.Reason);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<BookingDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    /// <summary>POST /api/bookings/5/complete</summary>
    [HttpPost("{id:int}/complete")]
    public async Task<ActionResult<CommandResponse<BookingDto>>> Complete(int id)
    {
        var result = await _bookings.MarkCompletedAsync(id);
        if (result.Status != ResultStatus.Ok) return FromFailure(result);
        return new CommandResponse<BookingDto>(ApiMapper.ToDto(result.Value!), result.Message);
    }

    /// <summary>GET /api/bookings/availability?startDate=&amp;startTime=&amp;endDate=&amp;endTime=&amp;excludeId=</summary>
    [HttpGet("availability")]
    public Task<AvailabilityResult> Availability(DateTime startDate, TimeSpan? startTime, DateTime? endDate, TimeSpan? endTime, int? excludeId) =>
        _bookings.CheckAvailabilityAsync(startDate, startTime, endDate, endTime, excludeId);
}
