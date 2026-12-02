using System.Globalization;
using ClosedXML.Excel;
using MongoDB.Driver;
using PartyPlotBooking.Data;
using PartyPlotBooking.Helpers;
using PartyPlotBooking.Models;
using PartyPlotBooking.ViewModels;

namespace PartyPlotBooking.Services;

/// <summary>Reports (daily, monthly, date-wise, customer-wise, status, payment) and the Excel export.</summary>
public class ReportService
{
    private readonly MongoDbContext _ctx;

    public ReportService(MongoDbContext ctx) => _ctx = ctx;

    /// <summary>Builds a report: period rules per report type, filters, totals (cancelled excluded unless filtered to Cancelled) and summaries.</summary>
    public async Task<ReportViewModel> BuildAsync(ReportFilter f)
    {
        if (!ReportTypes.Names.ContainsKey(f.Type ?? ""))
            f.Type = ReportTypes.Daily;

        var today = DateTime.Today;
        DateTime from, to;

        switch (f.Type)
        {
            case ReportTypes.Daily:
                from = to = (f.FromDate ?? today).Date;
                f.FromDate = f.ToDate = from;
                break;

            case ReportTypes.Monthly:
                if (!DateTime.TryParseExact(f.Month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture,
                        DateTimeStyles.None, out var monthStart))
                    monthStart = new DateTime(today.Year, today.Month, 1);
                from = monthStart;
                to = monthStart.AddMonths(1).AddDays(-1);
                f.Month = monthStart.ToString("yyyy-MM");
                f.FromDate = from;
                f.ToDate = to;
                break;

            default: // date-wise, customer-wise, status, payment -> From/To (default: current month)
                from = (f.FromDate ?? new DateTime(today.Year, today.Month, 1)).Date;
                to = (f.ToDate ?? new DateTime(today.Year, today.Month, 1).AddMonths(1).AddDays(-1)).Date;
                if (from > to) (from, to) = (to, from);
                f.FromDate = from;
                f.ToDate = to;
                break;
        }

        var periodEnd = to.AddDays(1);
        // Every event that takes place (even partly) within the period.
        var filter = MongoQuery.Overlapping(from, periodEnd);

        if (!string.IsNullOrWhiteSpace(f.Customer))
        {
            // Customer name/mobile live in "customers": find those ids first (design D2).
            var customerIds = await _ctx.CustomerIdsMatchingAsync(f.Customer.Trim());
            filter &= Builders<Booking>.Filter.In(b => b.CustomerId, customerIds);
        }

        if (f.Status.HasValue)
            filter &= Builders<Booking>.Filter.Eq(b => b.Status, f.Status.Value);

        var rows = await _ctx.WithCustomersAsync(await _ctx.Bookings.Find(filter)
            .SortBy(b => b.StartDateTime).ThenBy(b => b.Id)
            .ToListAsync());

        // Cancelled bookings are excluded from money totals (unless the admin asked for cancelled only).
        var excludeCancelled = f.Status != BookingStatus.Cancelled;
        var counted = excludeCancelled ? rows.Where(b => b.Status != BookingStatus.Cancelled).ToList() : rows;

        var vm = new ReportViewModel
        {
            Filter = f,
            From = from,
            To = to,
            Rows = rows,
            CountedBookings = counted.Count,
            TotalAmount = counted.Sum(b => b.TotalAmount),
            TotalAdvance = counted.Sum(b => b.AdvanceAmount),
            TotalRemaining = counted.Sum(b => b.RemainingAmount),
            TotalsExcludeCancelled = excludeCancelled && rows.Any(b => b.Status == BookingStatus.Cancelled)
        };

        if (f.Type == ReportTypes.CustomerWise)
        {
            vm.CustomerSummary = rows
                .GroupBy(b => b.CustomerId)
                .Select(g =>
                {
                    var active = g.Where(b => b.Status != BookingStatus.Cancelled || !excludeCancelled).ToList();
                    return new CustomerSummaryRow
                    {
                        CustomerName = g.First().Customer?.CustomerName ?? "",
                        MobileNumber = g.First().Customer?.MobileNumber ?? "",
                        TotalBookings = g.Count(b => b.Status != BookingStatus.Cancelled),
                        CancelledBookings = g.Count(b => b.Status == BookingStatus.Cancelled),
                        TotalAmount = active.Sum(b => b.TotalAmount),
                        AdvanceAmount = active.Sum(b => b.AdvanceAmount),
                        RemainingAmount = active.Sum(b => b.RemainingAmount)
                    };
                })
                .OrderByDescending(c => c.TotalAmount)
                .ToList();
        }

        if (f.Type == ReportTypes.Status)
        {
            vm.StatusSummary = Enum.GetValues<BookingStatus>()
                .Select(status =>
                {
                    var g = rows.Where(b => b.Status == status).ToList();
                    return new StatusSummaryRow
                    {
                        Status = status,
                        Count = g.Count,
                        TotalAmount = g.Sum(b => b.TotalAmount),
                        AdvanceAmount = g.Sum(b => b.AdvanceAmount),
                        RemainingAmount = g.Sum(b => b.RemainingAmount)
                    };
                })
                .ToList();
        }

        return vm;
    }

    /// <summary>Builds the report and returns it as an .xlsx file (ClosedXML).</summary>
    public async Task<(byte[] Content, string FileName)> ExportAsync(ReportFilter filter)
    {
        var report = await BuildAsync(filter);

        using var workbook = new XLWorkbook();
        var ws = workbook.Worksheets.Add("Report");

        ws.Cell(1, 1).Value = "Party Plot Booking - " + report.Title;
        ws.Cell(1, 1).Style.Font.Bold = true;
        ws.Cell(1, 1).Style.Font.FontSize = 14;
        ws.Cell(2, 1).Value = "Period: " + report.PeriodText +
                              (string.IsNullOrWhiteSpace(filter.Customer) ? "" : " | Customer: " + filter.Customer) +
                              (filter.Status.HasValue ? " | Status: " + filter.Status : "");
        ws.Cell(3, 1).Value = "Generated: " + Fmt.DateTimeText(DateTime.Now);

        var row = 5;
        if (report.Filter.Type == ReportTypes.CustomerWise)
        {
            row = WriteTable(ws, row,
                new[] { "Customer Name", "Mobile", "Bookings", "Cancelled", "Total Amount", "Advance", "Remaining" },
                report.CustomerSummary.Select(c => new object[]
                    { c.CustomerName, c.MobileNumber, c.TotalBookings, c.CancelledBookings, c.TotalAmount, c.AdvanceAmount, c.RemainingAmount }));
        }
        else if (report.Filter.Type == ReportTypes.Status)
        {
            row = WriteTable(ws, row,
                new[] { "Status", "Bookings", "Total Amount", "Advance", "Remaining" },
                report.StatusSummary.Select(s => new object[]
                    { s.Status.ToString(), s.Count, s.TotalAmount, s.AdvanceAmount, s.RemainingAmount }));
        }
        else
        {
            var isPayment = report.Filter.Type == ReportTypes.Payment;
            var headers = new List<string> { "Booking No.", "Event Start", "Event End", "Days", "Customer", "Mobile", "Event", "Status", "Total Amount", "Advance", "Remaining" };
            if (isPayment) headers.Add("Payment Status");

            row = WriteTable(ws, row, headers.ToArray(), report.Rows.Select(b =>
            {
                var cells = new List<object>
                {
                    b.BookingNumber, b.StartDateTime, b.EndDateTime, b.NumberOfDays,
                    b.Customer?.CustomerName ?? "", b.Customer?.MobileNumber ?? "", b.EventName, b.Status.ToString(),
                    b.TotalAmount, b.AdvanceAmount, b.RemainingAmount
                };
                if (isPayment) cells.Add(Fmt.PaymentStatus(b.TotalAmount, b.AdvanceAmount));
                return cells.ToArray();
            }));
        }

        // Totals
        row++;
        ws.Cell(row, 1).Value = "Bookings counted";
        ws.Cell(row, 2).Value = report.CountedBookings;
        ws.Cell(row + 1, 1).Value = "Total Booking Amount";
        ws.Cell(row + 1, 2).Value = report.TotalAmount;
        ws.Cell(row + 2, 1).Value = "Total Advance Received";
        ws.Cell(row + 2, 2).Value = report.TotalAdvance;
        ws.Cell(row + 3, 1).Value = "Total Remaining Amount";
        ws.Cell(row + 3, 2).Value = report.TotalRemaining;
        ws.Range(row, 1, row + 3, 1).Style.Font.Bold = true;
        ws.Range(row + 1, 2, row + 3, 2).Style.NumberFormat.Format = "#,##0.00";
        if (report.TotalsExcludeCancelled)
            ws.Cell(row + 4, 1).Value = "Note: totals exclude cancelled bookings.";

        ws.Columns().AdjustToContents();

        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        return (stream.ToArray(), $"{report.Filter.Type}-report-{DateTime.Now:yyyyMMdd-HHmm}.xlsx");
    }

    public const string ExcelContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private static int WriteTable(IXLWorksheet ws, int startRow, string[] headers, IEnumerable<object[]> data)
    {
        for (var i = 0; i < headers.Length; i++)
            ws.Cell(startRow, i + 1).Value = headers[i];

        var header = ws.Range(startRow, 1, startRow, headers.Length);
        header.Style.Font.Bold = true;
        header.Style.Fill.BackgroundColor = XLColor.FromHtml("#E9ECEF");

        var row = startRow + 1;
        foreach (var cells in data)
        {
            for (var i = 0; i < cells.Length; i++)
            {
                var cell = ws.Cell(row, i + 1);
                switch (cells[i])
                {
                    case decimal d:
                        cell.Value = d;
                        cell.Style.NumberFormat.Format = "#,##0.00";
                        break;
                    case int n:
                        cell.Value = n;
                        break;
                    case DateTime dt:
                        cell.Value = dt;
                        cell.Style.DateFormat.Format = "dd-mmm-yyyy hh:mm AM/PM";
                        break;
                    default:
                        cell.Value = cells[i]?.ToString() ?? "";
                        break;
                }
            }
            row++;
        }

        if (row == startRow + 1)
        {
            ws.Cell(row, 1).Value = "No records found.";
            row++;
        }
        return row;
    }
}
