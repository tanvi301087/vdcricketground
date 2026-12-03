import { useMemo, useState, type ReactNode } from 'react';

export interface DataColumn<T> {
  key: string;
  label: string;
  /** Cell content (default: the row's value for `key`). */
  render?: (row: T) => ReactNode;
  /** Value used for sorting (default: the row's value for `key`). Omit `sortable` to turn sorting off. */
  sortValue?: (row: T) => string | number;
  sortable?: boolean;
  align?: 'end';
  /** Bootstrap classes, e.g. "d-none d-md-table-cell" to hide on phones. */
  className?: string;
}

/**
 * Client-side table: click a heading to sort, type to search the visible text, page through 25 rows at a time.
 * The page loads the filtered rows from the server; this only arranges them.
 */
export function DataTable<T>({ id, columns, rows, rowKey, searchText, initialSort, rowClassName, footer, empty = 'No records found.', pageSize = 25 }: {
  id?: string;
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  /** Text a row can be found by with the search box. */
  searchText?: (row: T) => string;
  initialSort?: { key: string; desc?: boolean };
  rowClassName?: (row: T) => string;
  footer?: ReactNode;
  empty?: string;
  pageSize?: number;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = q && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      const value = (r: T) => (col?.sortValue ? col.sortValue(r) : ((r as Record<string, unknown>)[sort.key] as string | number) ?? '');
      list = [...list].sort((a, b) => {
        const x = value(a);
        const y = value(b);
        const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true });
        return sort.desc ? -cmp : cmp;
      });
    }
    return list;
  }, [rows, query, sort, columns, searchText]);

  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages);
  const pageRows = shown.slice((current - 1) * pageSize, current * pageSize);

  const toggle = (key: string) => {
    setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: false }));
    setPage(1);
  };

  return (
    <div className="data-table">
      {searchText && (
        <div className="d-flex align-items-center gap-2 mb-2 no-print">
          <div className="input-group input-group-sm" style={{ maxWidth: 320 }}>
            <span className="input-group-text"><i className="bi bi-search"></i></span>
            <input type="search" className="form-control" placeholder="Search in results…" value={query} aria-label="Search in results"
              onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
          </div>
          <span className="small text-muted ms-auto">{shown.length} record{shown.length === 1 ? '' : 's'}</span>
        </div>
      )}
      <div className="table-responsive">
        <table className="table table-hover table-sm align-middle mb-2" id={id}>
          <thead className="table-light">
            <tr>
              {columns.map((c) => {
                const sortable = c.sortable !== false;
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} className={`${c.align === 'end' ? 'text-end' : ''} ${c.className ?? ''} text-nowrap`}
                    aria-sort={active ? (sort?.desc ? 'descending' : 'ascending') : undefined}>
                    {sortable ? (
                      <button type="button" className="btn btn-link btn-sm p-0 text-reset text-decoration-none fw-semibold" onClick={() => toggle(c.key)}>
                        {c.label} <i className={`bi ${active ? (sort?.desc ? 'bi-sort-down' : 'bi-sort-up') : 'bi-arrow-down-up text-muted'} small`}></i>
                      </button>
                    ) : c.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr><td colSpan={columns.length} className="text-center text-muted py-4">{empty}</td></tr>
            )}
            {pageRows.map((r) => (
              <tr key={rowKey(r)} className={rowClassName?.(r) ?? ''}>
                {columns.map((c) => (
                  <td key={c.key} className={`${c.align === 'end' ? 'text-end text-nowrap' : ''} ${c.className ?? ''}`}>
                    {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot className="table-light fw-semibold">{footer}</tfoot>}
        </table>
      </div>
      {pages > 1 && (
        <nav className="d-flex justify-content-between align-items-center no-print" aria-label="Table pages">
          <span className="small text-muted">Page {current} of {pages}</span>
          <div className="btn-group btn-group-sm">
            <button type="button" className="btn btn-outline-secondary" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
            <button type="button" className="btn btn-outline-secondary" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
          </div>
        </nav>
      )}
    </div>
  );
}
