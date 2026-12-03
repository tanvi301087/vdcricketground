import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { financeService, type FinanceReportQuery } from '../../services/financeService';
import type { FinanceReport, ReportColumn, ReportSection } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';
import { date, money } from '../../utils/format';

const TABS = [
  { type: 'expenses', label: 'Expenses', icon: 'bi-receipt' },
  { type: 'collections', label: 'Booking Payments', icon: 'bi-cash-coin' },
  { type: 'pending', label: 'Pending Payments', icon: 'bi-hourglass-split' },
  { type: 'pnl', label: 'Profit & Loss', icon: 'bi-graph-up-arrow' },
] as const;
type ReportType = (typeof TABS)[number]['type'];

/** Which filters each report understands (the server ignores the rest). */
const FILTERS: Record<ReportType, string[]> = {
  expenses: ['categoryId', 'transactionType', 'mode', 'search'],
  collections: ['groundType', 'receivedBy', 'mode', 'search'],
  pending: ['groundType', 'paymentStatus', 'search'],
  pnl: [],
};

/** Expense, collection, pending and profit & loss reports with Excel, PDF and print. */
export function FinanceReportsPage() {
  usePageTitle('Financial Reports');
  const { get, key } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [exporting, setExporting] = useState(false);

  const type: ReportType = TABS.find((t) => t.type === get('type'))?.type ?? 'expenses';
  const q: FinanceReportQuery = {
    type,
    from: isValidIsoDate(get('from')) ? get('from') : null,
    to: isValidIsoDate(get('to')) ? get('to') : null,
    ...Object.fromEntries(FILTERS[type].map((f) => [f, get(f) || null])),
  };
  const options = useApiQuery(() => financeService.options(), []);
  const categories = useApiQuery(() => financeService.categories(), []);
  const { data, loading, error, reload } = useApiQuery(() => financeService.report(q), [key]);
  const show = (f: string) => FILTERS[type].includes(f);

  const onFilter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const params: Record<string, string> = { type };
    for (const [k, v] of f.entries()) params[k] = String(v).trim();
    navigate(`/finance-reports${buildQuery(params)}`);
  };
  const exportAs = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try { await financeService.exportReport(q, format); } catch { flash.error('The report could not be exported.'); } finally { setExporting(false); }
  };

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-header bg-white no-print">
        <ul className="nav nav-tabs card-header-tabs flex-nowrap overflow-auto">
          {TABS.map((t) => (
            <li className="nav-item" key={t.type}>
              <Link className={`nav-link text-nowrap ${type === t.type ? 'active' : ''}`} to={`/finance-reports?type=${t.type}`}><i className={`bi ${t.icon}`}></i> {t.label}</Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="card-body">
        <form key={key} onSubmit={onFilter} className="row g-2 mb-3 align-items-end no-print" id="financeReportFilter">
          <div className="col-6 col-lg-2"><label htmlFor="repFrom" className="form-label small text-muted mb-1">From</label>
            <input id="repFrom" type="date" name="from" className="form-control" defaultValue={q.from ?? ''} /></div>
          <div className="col-6 col-lg-2"><label htmlFor="repTo" className="form-label small text-muted mb-1">To</label>
            <input id="repTo" type="date" name="to" className="form-control" defaultValue={q.to ?? ''} /></div>
          {show('categoryId') && (
            <div className="col-6 col-lg-2"><label htmlFor="repCat" className="form-label small text-muted mb-1">Expense type</label>
              <select id="repCat" name="categoryId" className="form-select" defaultValue={q.categoryId ?? ''}>
                <option value="">All</option>{categories.data?.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </select></div>
          )}
          {show('transactionType') && (
            <div className="col-6 col-lg-1"><label htmlFor="repType" className="form-label small text-muted mb-1">Type</label>
              <select id="repType" name="transactionType" className="form-select" defaultValue={q.transactionType ?? ''}>
                <option value="">All</option><option value="Debit">Debit</option><option value="Credit">Credit</option>
              </select></div>
          )}
          {show('groundType') && (
            <div className="col-6 col-lg-2"><label htmlFor="repGround" className="form-label small text-muted mb-1">Ground</label>
              <select id="repGround" name="groundType" className="form-select" defaultValue={q.groundType ?? ''}>
                <option value="">All</option>{options.data?.groundTypes.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select></div>
          )}
          {show('receivedBy') && (
            <div className="col-6 col-lg-2"><label htmlFor="repReceiver" className="form-label small text-muted mb-1">Received by</label>
              <input id="repReceiver" name="receivedBy" className="form-control" defaultValue={q.receivedBy ?? ''} /></div>
          )}
          {show('mode') && (
            <div className="col-6 col-lg-1"><label htmlFor="repMode" className="form-label small text-muted mb-1">Mode</label>
              <select id="repMode" name="mode" className="form-select" defaultValue={q.mode ?? ''}>
                <option value="">All</option>{options.data?.paymentModes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select></div>
          )}
          {show('paymentStatus') && (
            <div className="col-6 col-lg-2"><label htmlFor="repStatus" className="form-label small text-muted mb-1">Payment status</label>
              <select id="repStatus" name="paymentStatus" className="form-select" defaultValue={q.paymentStatus ?? ''}>
                <option value="">Unpaid + Partially Paid</option>
                {options.data?.paymentStatuses.filter((s) => s.value !== 'Paid').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select></div>
          )}
          {show('search') && (
            <div className="col-6 col-lg-2"><label htmlFor="repSearch" className="form-label small text-muted mb-1">Search</label>
              <input id="repSearch" name="search" className="form-control" defaultValue={q.search ?? ''} /></div>
          )}
          <div className="col-12 col-lg d-flex gap-2 flex-wrap">
            <button type="submit" className="btn btn-primary"><i className="bi bi-funnel"></i> Show</button>
            <div className="btn-group ms-lg-auto">
              <button type="button" className="btn btn-outline-success" disabled={exporting} onClick={() => void exportAs('xlsx')} id="reportExcel"><i className="bi bi-file-earmark-excel"></i> Excel</button>
              <button type="button" className="btn btn-outline-danger" disabled={exporting} onClick={() => void exportAs('pdf')} id="reportPdf"><i className="bi bi-file-earmark-pdf"></i> PDF</button>
              <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}><i className="bi bi-printer"></i> Print</button>
            </div>
          </div>
        </form>

        {error && <ErrorPanel error={error} onRetry={reload} />}
        {loading && !data && <Spinner />}
        {data && <ReportView report={data} />}
      </div>
    </div>
  );
}

function cell(value: string | number | null | undefined, type: ReportColumn['type']) {
  if (value === null || value === undefined || value === '') return '';
  if (type === 'money') return money(Number(value));
  if (type === 'date') return isValidIsoDate(String(value)) ? date(String(value)) : String(value);
  return String(value);
}

const TONE = { credit: 'text-success', debit: 'text-danger', net: '' } as const;

/** Renders any report the API builds: summary boxes, then one table per section. */
export function ReportView({ report }: { report: FinanceReport }) {
  return (
    <div id="financeReport">
      <div className="mb-3">
        <h5 className="mb-0">{report.title}</h5>
        <div className="small text-muted">{report.periodText}</div>
      </div>
      {report.summary.length > 0 && (
        <div className="row g-2 text-center mb-3" id="reportSummary">
          {report.summary.map((s) => {
            const numeric = typeof s.value === 'number';
            const tone = s.tone === 'net' && numeric ? ((s.value as number) < 0 ? 'text-danger' : 'text-success') : s.tone ? TONE[s.tone] : '';
            const text = s.type === 'money' && numeric ? money(s.value as number) : String(s.value);
            return <div key={s.label} className="col-6 col-md"><MoneyBox label={s.label} value={text} className={tone} /></div>;
          })}
        </div>
      )}
      {report.sections.map((s) => <Section key={s.title} section={s} />)}
      {report.note && <p className="small text-muted mb-0"><i className="bi bi-info-circle"></i> {report.note}</p>}
    </div>
  );
}

function Section({ section }: { section: ReportSection }) {
  const right = (c: ReportColumn) => (c.type === 'money' || c.type === 'number' ? 'text-end text-nowrap' : '');
  return (
    <div className="mb-4">
      <h6 className="section-title">{section.title}</h6>
      <div className="table-responsive">
        <table className="table table-sm table-hover align-middle mb-0">
          <thead className="table-light">
            <tr>{section.columns.map((c) => <th key={c.key} className={`${right(c)} text-nowrap`}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {section.rows.length === 0 && <tr><td colSpan={section.columns.length} className="text-center text-muted py-3">No records for this period.</td></tr>}
            {section.rows.map((r, i) => (
              <tr key={i}>{section.columns.map((c) => <td key={c.key} className={right(c)}>{cell(r[c.key], c.type)}</td>)}</tr>
            ))}
          </tbody>
          {section.totals && section.rows.length > 0 && (
            <tfoot className="table-light fw-semibold">
              <tr>{section.columns.map((c) => <td key={c.key} className={right(c)}>{cell(section.totals![c.key], c.type)}</td>)}</tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
