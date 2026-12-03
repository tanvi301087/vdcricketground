import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '../../components/common/DataTable';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { financeService, type LedgerQuery } from '../../services/financeService';
import type { LedgerRow, TransactionType } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';
import { date, money } from '../../utils/format';

/**
 * Cash ledger: every payment, refund, expense and other income in date order with a running balance
 * (previous balance + credit − debit). Can be narrowed to one customer or one booking.
 */
export function LedgerPage() {
  usePageTitle('Ledger');
  const { get, key } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [exporting, setExporting] = useState(false);

  const q: LedgerQuery = {
    from: isValidIsoDate(get('from')) ? get('from') : null,
    to: isValidIsoDate(get('to')) ? get('to') : null,
    category: get('category') || null,
    type: (['Debit', 'Credit'] as TransactionType[]).find((t) => t === get('type')) ?? null,
    customerId: Number(get('customerId')) || null,
    bookingId: Number(get('bookingId')) || null,
  };
  const hasFilter = Object.values(q).some(Boolean);
  const options = useApiQuery(() => financeService.options(), []);
  const { data, loading, error, reload } = useApiQuery(() => financeService.ledger(q), [key]);

  const scope = data?.rows.find((r) => (q.bookingId ? r.bookingId === q.bookingId : r.customerId === q.customerId));
  const scopeText = q.bookingId ? `Booking ${scope?.bookingNumber ?? `#${q.bookingId}`}` : q.customerId ? `Customer ${scope?.customerName ?? `#${q.customerId}`}` : null;

  const onFilter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (n: string) => String(f.get(n) ?? '');
    navigate(`/ledger${buildQuery({
      from: v('from'), to: v('to'), category: v('category'), type: v('type'),
      customerId: q.customerId ? String(q.customerId) : '', bookingId: q.bookingId ? String(q.bookingId) : '',
    })}`);
  };
  const exportAs = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try { await financeService.exportLedger(q, format); } catch { flash.error('The ledger could not be exported.'); } finally { setExporting(false); }
  };

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        {scopeText && (
          <div className="alert alert-info d-flex align-items-center py-2">
            <span><i className="bi bi-funnel"></i> Showing the ledger for <strong>{scopeText}</strong></span>
            <Link to="/ledger" className="ms-auto small">Show full ledger</Link>
          </div>
        )}
        <form key={key} onSubmit={onFilter} className="row g-2 mb-3 align-items-end no-print">
          <div className="col-6 col-lg-2"><label htmlFor="ledFrom" className="form-label small text-muted mb-1">From</label>
            <input id="ledFrom" type="date" name="from" className="form-control" defaultValue={q.from ?? ''} /></div>
          <div className="col-6 col-lg-2"><label htmlFor="ledTo" className="form-label small text-muted mb-1">To</label>
            <input id="ledTo" type="date" name="to" className="form-control" defaultValue={q.to ?? ''} /></div>
          <div className="col-6 col-lg-3"><label htmlFor="ledCat" className="form-label small text-muted mb-1">Category</label>
            <select id="ledCat" name="category" className="form-select" defaultValue={q.category ?? ''}>
              <option value="">All</option>{options.data?.ledgerCategories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select></div>
          <div className="col-6 col-lg-2"><label htmlFor="ledType" className="form-label small text-muted mb-1">Type</label>
            <select id="ledType" name="type" className="form-select" defaultValue={q.type ?? ''}>
              <option value="">Debit + Credit</option><option value="Debit">Debit only</option><option value="Credit">Credit only</option>
            </select></div>
          <div className="col-lg-3 d-flex gap-2 flex-wrap">
            <button type="submit" className="btn btn-outline-primary" title="Filter"><i className="bi bi-funnel"></i></button>
            {hasFilter && <Link to="/ledger" className="btn btn-outline-secondary" title="Clear">✕</Link>}
            <div className="btn-group ms-lg-auto">
              <button type="button" className="btn btn-outline-success" disabled={exporting} onClick={() => void exportAs('xlsx')} id="ledgerExcel"><i className="bi bi-file-earmark-excel"></i> Excel</button>
              <button type="button" className="btn btn-outline-danger" disabled={exporting} onClick={() => void exportAs('pdf')}><i className="bi bi-file-earmark-pdf"></i> PDF</button>
              <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}><i className="bi bi-printer"></i></button>
            </div>
          </div>
        </form>

        {error && <ErrorPanel error={error} onRetry={reload} />}
        {loading && !data && <Spinner />}
        {data && (
          <>
            <div className="row g-2 text-center mb-3" id="ledgerTotals">
              <div className="col-6 col-md-3"><MoneyBox label="Opening balance" value={money(data.openingBalance)} /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Total credit" value={money(data.totalCredit)} className="text-success" /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Total debit" value={money(data.totalDebit)} className="text-danger" /></div>
              <div className="col-6 col-md-3"><MoneyBox label="Closing balance" value={money(data.closingBalance)} className={data.closingBalance < 0 ? 'text-danger' : 'text-success'} /></div>
            </div>
            {/* Sorting would break the running balance, so the ledger keeps date order. */}
            <DataTable<LedgerRow & { seq: number }>
              id="ledgerTable"
              rows={data.rows.map((r, seq) => ({ ...r, seq }))}
              rowKey={(r) => `${r.source}-${r.sourceId}`}
              pageSize={100}
              searchText={(r) => `${r.number} ${r.description} ${r.category} ${r.customerName ?? ''} ${r.bookingNumber ?? ''} ${r.receivedBy ?? ''}`}
              empty="No transactions in this period."
              columns={[
                { key: 'date', label: 'Date', sortable: false, className: 'text-nowrap', render: (r) => date(r.date) },
                { key: 'number', label: 'Voucher', sortable: false, className: 'd-none d-md-table-cell text-nowrap' },
                { key: 'description', label: 'Particulars', sortable: false, className: 'ledger-particulars', render: (r) => (
                  <>
                    {r.description}
                    {r.bookingId && (
                      <small className="d-none d-md-block text-muted">
                        <Link to={`/bookings/${r.bookingId}`}>{r.bookingNumber}</Link>
                        {r.customerId && <> · <Link to={`/ledger?customerId=${r.customerId}`}>{r.customerName}</Link></>}
                        {r.receivedBy && <> · by {r.receivedBy}</>}
                      </small>
                    )}
                  </>
                ) },
                { key: 'category', label: 'Category', sortable: false, className: 'd-none d-lg-table-cell' },
                { key: 'paymentMode', label: 'Mode', sortable: false, className: 'd-none d-lg-table-cell' },
                { key: 'debit', label: 'Debit', sortable: false, align: 'end', render: (r) => (r.debit ? <span className="text-danger">{money(r.debit)}</span> : '') },
                { key: 'credit', label: 'Credit', sortable: false, align: 'end', render: (r) => (r.credit ? <span className="text-success">{money(r.credit)}</span> : '') },
                { key: 'balance', label: 'Balance', sortable: false, align: 'end', render: (r) => <strong>{money(r.balance)}</strong> },
              ]}
            />
          </>
        )}
      </div>
    </div>
  );
}
