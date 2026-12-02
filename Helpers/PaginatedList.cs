using MongoDB.Driver;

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

    /// <summary>One page of a MongoDB query: counts all matches, then skips to the requested page (clamped to 1..last).</summary>
    public static async Task<PaginatedList<T>> CreateAsync(IFindFluent<T, T> source, int pageIndex, int pageSize)
    {
        var count = (int)await source.CountDocumentsAsync();
        pageIndex = ClampPage(pageIndex, count, pageSize);
        var items = await source.Skip((pageIndex - 1) * pageSize).Limit(pageSize).ToListAsync();
        return new PaginatedList<T>(items, count, pageIndex, pageSize);
    }

    /// <summary>Page number limited to the pages that exist (an empty list still has page 1).</summary>
    public static int ClampPage(int pageIndex, int count, int pageSize) =>
        Math.Clamp(pageIndex, 1, Math.Max(1, (int)Math.Ceiling(count / (double)pageSize)));
}
