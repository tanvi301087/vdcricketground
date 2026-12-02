import { Link, useLocation } from 'react-router';

export interface PagingInfo {
  pageIndex: number;
  totalPages: number;
  totalCount: number;
  firstItem: number;
  lastItem: number;
}

/** "Showing 1 to 10 of 25 records" + page links. Keeps the current search/filter values (like _Pagination.cshtml). */
export function Pagination({ paging }: { paging: PagingInfo }) {
  const location = useLocation();

  const pageUrl = (page: number) => {
    const params = new URLSearchParams(location.search);
    for (const key of [...params.keys()]) if (key.toLowerCase() === 'page') params.delete(key);
    params.set('page', String(page));
    return `${location.pathname}?${params.toString()}`;
  };

  const { pageIndex, totalPages } = paging;
  const startPage = Math.max(1, pageIndex - 2);
  const endPage = Math.min(totalPages, pageIndex + 2);
  const pages: number[] = [];
  for (let i = startPage; i <= endPage; i++) pages.push(i);

  return (
    <div className="d-flex flex-column flex-md-row justify-content-between align-items-center gap-2 mt-3 no-print">
      <div className="text-muted small">
        Showing <strong>{paging.firstItem}</strong> to <strong>{paging.lastItem}</strong> of{' '}
        <strong>{paging.totalCount}</strong> records
      </div>
      {totalPages > 1 && (
        <nav aria-label="Pages">
          <ul className="pagination pagination-sm mb-0">
            <li className={`page-item ${pageIndex <= 1 ? 'disabled' : ''}`}>
              <Link className="page-link" to={pageUrl(pageIndex - 1)}>
                &laquo; Prev
              </Link>
            </li>
            {startPage > 1 && (
              <>
                <li className="page-item">
                  <Link className="page-link" to={pageUrl(1)}>1</Link>
                </li>
                {startPage > 2 && (
                  <li className="page-item disabled"><span className="page-link">…</span></li>
                )}
              </>
            )}
            {pages.map((i) => (
              <li key={i} className={`page-item ${i === pageIndex ? 'active' : ''}`}>
                <Link className="page-link" to={pageUrl(i)} aria-current={i === pageIndex ? 'page' : undefined}>
                  {i}
                </Link>
              </li>
            ))}
            {endPage < totalPages && (
              <>
                {endPage < totalPages - 1 && (
                  <li className="page-item disabled"><span className="page-link">…</span></li>
                )}
                <li className="page-item">
                  <Link className="page-link" to={pageUrl(totalPages)}>{totalPages}</Link>
                </li>
              </>
            )}
            <li className={`page-item ${pageIndex >= totalPages ? 'disabled' : ''}`}>
              <Link className="page-link" to={pageUrl(pageIndex + 1)}>
                Next &raquo;
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </div>
  );
}
