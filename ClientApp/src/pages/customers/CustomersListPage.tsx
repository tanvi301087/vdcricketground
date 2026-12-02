import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { Pagination } from '../../components/common/Pagination';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { customerService } from '../../services/customerService';
import { isApiError } from '../../utils/errors';
import { date } from '../../utils/format';

export function CustomersListPage() {
  usePageTitle('Customers');
  const { get, getInt, key } = useQueryParams();
  const search = get('search');
  const page = getInt('page') ?? 1;
  const navigate = useNavigate();
  const location = useLocation();
  const confirm = useConfirm();
  const flash = useFlash();

  const { data, loading, error, reload } = useApiQuery(() => customerService.list(search, page), [key]);

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get('search') ?? '');
    navigate(`/customers${buildQuery({ search: text.trim() })}`);
  };

  const onDelete = async (id: number, name: string) => {
    if (!(await confirm({ message: `Delete customer "${name}"? This cannot be undone.`, confirmText: 'Delete' }))) return;
    try {
      const result = await customerService.remove(id);
      flash.success(result.message ?? 'Customer deleted.', '/customers');
    } catch (e) {
      flash.error(isApiError(e) ? e.message : 'The customer could not be deleted.', '/customers');
    }
    // Same as before: return to the first page of the full list.
    if (location.search === '') reload();
    else navigate('/customers');
  };

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        <div className="d-flex flex-column flex-md-row gap-2 mb-3">
          <form key={search ?? ''} onSubmit={onSearch} className="d-flex gap-2 flex-grow-1" role="search">
            <div className="input-group">
              <span className="input-group-text"><i className="bi bi-search"></i></span>
              <input type="text" name="search" defaultValue={search ?? ''}
                className="form-control" placeholder="Search by customer name or mobile number" aria-label="Search customers" />
            </div>
            <button type="submit" className="btn btn-outline-primary">Search</button>
            {search && <Link to="/customers" className="btn btn-outline-secondary">Clear</Link>}
          </form>
          <Link to="/customers/new" className="btn btn-primary"><i className="bi bi-person-plus"></i> Add Customer</Link>
        </div>

        {error && <ErrorPanel error={error} onRetry={reload} />}
        {loading && !data && <Spinner />}

        {data && (
          <>
            <div className="table-responsive">
              <table className="table table-hover align-middle">
                <thead className="table-light">
                  <tr>
                    <th>Customer Name</th>
                    <th>Mobile Number</th>
                    <th className="d-none d-md-table-cell">Email</th>
                    <th className="d-none d-md-table-cell">City</th>
                    <th className="text-center">Bookings</th>
                    <th className="d-none d-lg-table-cell">Created Date</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody style={{ opacity: loading ? 0.6 : 1 }}>
                  {data.items.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center text-muted py-5">
                        <i className="bi bi-people fs-2 d-block mb-2"></i>
                        {search ? 'No customers match your search.' : 'No customers added yet.'}
                      </td>
                    </tr>
                  )}
                  {data.items.map((c) => (
                    <tr key={c.id}>
                      <td><Link to={`/customers/${c.id}`} className="fw-semibold text-decoration-none">{c.customerName}</Link></td>
                      <td><a href={`tel:${c.mobileNumber}`} className="text-decoration-none">{c.mobileNumber}</a></td>
                      <td className="d-none d-md-table-cell">{c.email}</td>
                      <td className="d-none d-md-table-cell">{c.city}</td>
                      <td className="text-center"><span className="badge rounded-pill text-bg-light border">{c.bookingCount}</span></td>
                      <td className="d-none d-lg-table-cell">{date(c.createdDate)}</td>
                      <td className="text-end text-nowrap">
                        <Link to={`/bookings/new?customerId=${c.id}`} className="btn btn-sm btn-outline-success me-1" title="New booking"><i className="bi bi-calendar-plus"></i></Link>
                        <Link to={`/customers/${c.id}`} className="btn btn-sm btn-outline-secondary me-1" title="View"><i className="bi bi-eye"></i></Link>
                        <Link to={`/customers/${c.id}/edit`} className="btn btn-sm btn-outline-primary me-1" title="Edit"><i className="bi bi-pencil"></i></Link>
                        {c.bookingCount === 0 ? (
                          <button type="button" className="btn btn-sm btn-outline-danger" title="Delete" onClick={() => onDelete(c.id, c.customerName)}>
                            <i className="bi bi-trash"></i>
                          </button>
                        ) : (
                          <button type="button" className="btn btn-sm btn-outline-danger" disabled title="Customers with bookings cannot be deleted">
                            <i className="bi bi-trash"></i>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination paging={data} />
          </>
        )}
      </div>
    </div>
  );
}
