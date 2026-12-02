using Microsoft.AspNetCore.Mvc;
using PartyPlotBooking.Api;
using PartyPlotBooking.Services;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Controllers.Api;

/// <summary>GET /api/dashboard?year=</summary>
[Route("api/dashboard")]
public class DashboardApiController : ApiControllerBase
{
    private readonly DashboardService _dashboard;

    public DashboardApiController(DashboardService dashboard) => _dashboard = dashboard;

    [HttpGet]
    public async Task<DashboardDto> Get(int? year) => ApiMapper.ToDto(await _dashboard.GetAsync(year));
}

/// <summary>Booking calendar: month grid, year view and day details.</summary>
[Route("api/calendar")]
public class CalendarApiController : ApiControllerBase
{
    private readonly CalendarService _calendar;

    public CalendarApiController(CalendarService calendar) => _calendar = calendar;

    /// <summary>GET /api/calendar/month?year=2026&amp;month=12</summary>
    [HttpGet("month")]
    public async Task<CalendarMonthDto> Month(int? year, int? month) => ApiMapper.ToDto(await _calendar.GetMonthAsync(year, month));

    /// <summary>GET /api/calendar/year?year=2026</summary>
    [HttpGet("year")]
    public async Task<CalendarYearDto> Year(int? year) => ApiMapper.ToDto(await _calendar.GetYearAsync(year));

    /// <summary>GET /api/calendar/day?date=2026-12-25</summary>
    [HttpGet("day")]
    public async Task<CalendarDayDetailsDto> Day(DateTime date) => ApiMapper.ToDto(await _calendar.GetDayAsync(date));
}

/// <summary>Reports and Excel export. Same filter names as before (type, fromDate, toDate, month, customer, status).</summary>
[Route("api/reports")]
public class ReportsApiController : ApiControllerBase
{
    private readonly ReportService _reports;

    public ReportsApiController(ReportService reports) => _reports = reports;

    [HttpGet]
    public async Task<ReportDto> Get([FromQuery] ReportFilter filter) => ApiMapper.ToDto(await _reports.BuildAsync(filter));

    /// <summary>GET /api/reports/export?…: .xlsx download.</summary>
    [HttpGet("export")]
    [Produces(ReportService.ExcelContentType)]
    public async Task<IActionResult> Export([FromQuery] ReportFilter filter)
    {
        var (content, fileName) = await _reports.ExportAsync(filter);
        return File(content, ReportService.ExcelContentType, fileName);
    }
}
