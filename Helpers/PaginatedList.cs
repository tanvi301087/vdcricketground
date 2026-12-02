using Microsoft.EntityFrameworkCore;

namespace PartyPlotBooking.Helpers;

/// <summary>A page of results plus paging information (returned to the React app as PagedResult).</summary>
public class PaginatedList<T> : List<T>
{
    public int PageIndex { get; }
    public int TotalPages { get; }
    public int TotalCount { get; }
    public int PageSize { get; }

    public PaginatedList(List<T> items, int count, int pageIndex, int pageSize)
    {
        PageIndex = pageIndex;
        PageSize = pageSize;
        TotalCount = count;
        TotalPages = Math.Max(1, (int)Math.Ceiling(count / (double)pageSize));
        AddRange(items);
    }

    public int FirstItemNumber => TotalCount == 0 ? 0 : (PageIndex - 1) * PageSize + 1;
    public int LastItemNumber => Math.Min(PageIndex * PageSize, TotalCount);

    public static async Task<PaginatedList<T>> CreateAsync(IQueryable<T> source, int pageIndex, int pageSize)
    {
        var count = await source.CountAsync();
        var totalPages = Math.Max(1, (int)Math.Ceiling(count / (double)pageSize));
        pageIndex = Math.Clamp(pageIndex, 1, totalPages);

        var items = await source.Skip((pageIndex - 1) * pageSize).Take(pageSize).ToListAsync();
        return new PaginatedList<T>(items, count, pageIndex, pageSize);
    }
}
