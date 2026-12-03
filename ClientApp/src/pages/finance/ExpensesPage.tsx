import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '../../components/common/DataTable';
import { ErrorPanel, Spinner } from '../../components/common/Feedback';
import { MoneyBox } from '../../components/common/StatCard';
import { ExpenseDialog, ExpenseViewDialog } from '../../components/finance/ExpenseDialog';
import { ReasonDialog } from '../../components/finance/PaymentDialog';
import { useConfirm } from '../../context/ConfirmContext';
import { useFlash } from '../../context/FlashContext';
import { usePageTitle } from '../../context/PageTitleContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { buildQuery, useQueryParams } from '../../hooks/useQueryParams';
import { financeService } from '../../services/financeService';
import { PAYMENT_MODES, type ExpenseCategory, type FinanceEntry, type TransactionType } from '../../types/api';
import { isValidIsoDate } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { date, money } from '../../utils/format';

/** Expenses and other income (Debit / Credit entries), plus the category list. */
export function ExpensesPage() {
  usePageTitle('Expenses');
  const { get, key } = useQueryParams();
  const tab = get('tab') === 'categories' ? 'categories' : 'entries';
  return (
    <div className="card border-0 shadow-sm">
      <div className="card-header bg-white">
        <ul className="nav nav-tabs card-header-tabs">
          <li className="nav-item"><Link className={`nav-link ${tab === 'entries' ? 'active' : ''}`} to="/expenses"><i className="bi bi-receipt"></i> Entries</Link></li>
          <li className="nav-item"><Link className={`nav-link ${tab === 'categories' ? 'active' : ''}`} to="/expenses?tab=categories"><i className="bi bi-tags"></i> Categories</Link></li>
        </ul>
      </div>
      <div className="card-body">{tab === 'entries' ? <Entries queryKey={key} /> : <Categories />}</div>
    </div>
  );
}

function Entries({ queryKey }: { queryKey: string }) {
  const { get } = useQueryParams();
  const navigate = useNavigate();
  const flash = useFlash();
  const [editing, setEditing] = useState<FinanceEntry | 'new' | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<FinanceEntry | null>(null);

  const from = isValidIsoDate(get('from')) ? get('from') : null;
  const to = isValidIsoDate(get('to')) ? get('to') : null;
  const categoryId = Number(get('categoryId')) || null;
  const type = (['Debit', 'Credit'] as TransactionType[]).find((t) => t === get('type')) ?? null;
  const mode = PAYMENT_MODES.find((m) => m.value === get('mode'))?.value ?? null;
  const search = get('search');
  const includeDeleted = get('includeDeleted') === 'true';
  const hasFilter = !!(from || to || categoryId || type || mode || search || includeDeleted);

  const categories = useApiQuery(() => financeService.categories(), []);
  const { data, loading, error, reload } = useApiQuery(
    () => financeService.expenses({ from, to, categoryId, type, mode, search, includeDeleted: includeDeleted || undefined }), [queryKey]);

  const onFilter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (n: string) => String(f.get(n) ?? '');
    navigate(`/expenses${buildQuery({
      from: v('from'), to: v('to'), categoryId: v('categoryId'), type: v('type'), mode: v('mode'), search: v('search').trim(),
      includeDeleted: f.get('includeDeleted') ? 'true' : '',
    })}`);
  };
  const done = (message: string | null) => { if (message) flash.success(message); reload(); categories.reload(); };
  const restore = async (e: FinanceEntry) => {
    try { done((await financeService.restoreExpense(e.id)).message); } catch (x) { flash.error(isApiError(x) ? x.message : 'Could not restore.'); }
  };

  return (
    <>
      <form key={queryKey} onSubmit={onFilter} className="row g-2 mb-3 align-items-end">
        <div className="col-6 col-lg-2"><label htmlFor="expFrom" className="form-label small text-muted mb-1">From</label>
          <input id="expFrom" type="date" name="from" className="form-control" defaultValue={from ?? ''} /></div>
        <div className="col-6 col-lg-2"><label htmlFor="expTo" className="form-label small text-muted mb-1">To</label>
          <input id="expTo" type="date" name="to" className="form-control" defaultValue={to ?? ''} /></div>
        <div className="col-6 col-lg-2"><label htmlFor="expCat" className="form-label small text-muted mb-1">Expense type</label>
          <select id="expCat" name="categoryId" className="form-select" defaultValue={categoryId ? String(categoryId) : ''}>
            <option value="">All</option>{categories.data?.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </select></div>
        <div className="col-6 col-lg-1"><label htmlFor="expType" className="form-label small text-muted mb-1">Type</label>
          <select id="expType" name="type" className="form-select" defaultValue={type ?? ''}>
            <option value="">All</option><option value="Debit">Debit</option><option value="Credit">Credit</option>
          </select></div>
        <div className="col-6 col-lg-1"><label htmlFor="expMode" className="form-label small text-muted mb-1">Mode</label>
          <select id="expMode" name="mode" className="form-select" defaultValue={mode ?? ''}>
            <option value="">All</option>{PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select></div>
        <div className="col-6 col-lg-2"><label htmlFor="expSearch" className="form-label small text-muted mb-1">Description / ref.</label>
          <input id="expSearch" name="search" className="form-control" defaultValue={search ?? ''} /></div>
        <div className="col-lg-2 d-flex gap-2 align-items-center">
          <button type="submit" className="btn btn-outline-primary" title="Filter"><i className="bi bi-funnel"></i></button>
          {hasFilter && <Link to="/expenses" className="btn btn-outline-secondary" title="Clear">✕</Link>}
          <div className="form-check small mb-0">
            <input className="form-check-input" type="checkbox" id="expDeleted" name="includeDeleted" defaultChecked={includeDeleted} />
            <label className="form-check-label" htmlFor="expDeleted">Show deleted</label>
          </div>
        </div>
      </form>

      <div className="d-flex mb-3">
        <button type="button" className="btn btn-primary ms-auto" onClick={() => setEditing('new')} disabled={!categories.data}>
          <i className="bi bi-plus-lg"></i> New Entry
        </button>
      </div>

      {error && <ErrorPanel error={error} onRetry={reload} />}
      {loading && !data && <Spinner />}
      {data && (
        <>
          <div className="row g-2 text-center mb-3">
            <div className="col-4"><MoneyBox label="Total debit" value={money(data.totals.debit)} className="text-danger" /></div>
            <div className="col-4"><MoneyBox label="Total credit" value={money(data.totals.credit)} className="text-success" /></div>
            <div className="col-4"><MoneyBox label="Net balance" value={money(data.totals.net)} className={data.totals.net < 0 ? 'text-danger' : 'text-success'} /></div>
          </div>
          <DataTable<FinanceEntry>
            id="expensesTable"
            rows={data.items}
            rowKey={(r) => r.id}
            initialSort={{ key: 'entryDate', desc: true }}
            searchText={(r) => `${r.entryNumber} ${r.categoryName} ${r.description} ${r.referenceNumber ?? ''} ${r.notes ?? ''}`}
            rowClassName={(r) => (r.isDeleted ? 'text-muted text-decoration-line-through' : '')}
            empty={hasFilter ? 'No entries match your filters.' : 'No entries yet. Click "New Entry" to add one.'}
            columns={[
              { key: 'entryDate', label: 'Date', className: 'text-nowrap', render: (r) => date(r.entryDate) },
              { key: 'entryNumber', label: 'Entry No.', className: 'd-none d-md-table-cell text-nowrap' },
              { key: 'categoryName', label: 'Type' },
              { key: 'description', label: 'Description', render: (r) => <>{r.description}{r.isDeleted && <span className="badge bg-secondary ms-1">Deleted</span>}</> },
              { key: 'paymentModeText', label: 'Mode', className: 'd-none d-lg-table-cell' },
              { key: 'referenceNumber', label: 'Reference', className: 'd-none d-lg-table-cell' },
              { key: 'debit', label: 'Debit', align: 'end', sortValue: (r) => (r.transactionType === 'Debit' ? r.amount : 0),
                render: (r) => (r.transactionType === 'Debit' ? <span className="text-danger">{money(r.amount)}</span> : '') },
              { key: 'credit', label: 'Credit', align: 'end', sortValue: (r) => (r.transactionType === 'Credit' ? r.amount : 0),
                render: (r) => (r.transactionType === 'Credit' ? <span className="text-success">{money(r.amount)}</span> : '') },
              { key: 'actions', label: '', sortable: false, align: 'end', render: (r) => (
                <>
                  <button type="button" className="btn btn-sm btn-outline-secondary me-1" title="View" onClick={() => setViewing(r.id)}><i className="bi bi-eye"></i></button>
                  {r.isDeleted ? (
                    <button type="button" className="btn btn-sm btn-outline-success" title="Restore" onClick={() => void restore(r)}><i className="bi bi-arrow-counterclockwise"></i></button>
                  ) : (
                    <>
                      <button type="button" className="btn btn-sm btn-outline-primary me-1" title="Edit" onClick={() => setEditing(r)}><i className="bi bi-pencil"></i></button>
                      <button type="button" className="btn btn-sm btn-outline-danger" title="Delete" onClick={() => setDeleting(r)}><i className="bi bi-trash"></i></button>
                    </>
                  )}
                </>
              ) },
            ]}
            footer={
              <tr>
                <td colSpan={2} className="d-none d-md-table-cell">Totals</td><td className="d-md-none">Totals</td>
                <td colSpan={2}></td><td colSpan={2} className="d-none d-lg-table-cell"></td>
                <td className="text-end text-danger">{money(data.totals.debit)}</td>
                <td className="text-end text-success">{money(data.totals.credit)}</td><td></td>
              </tr>
            }
          />
        </>
      )}

      {editing && categories.data && (
        <ExpenseDialog entry={editing === 'new' ? null : editing} categories={categories.data}
          onHide={() => setEditing(null)} onSaved={(m) => { setEditing(null); done(m); }} />
      )}
      {viewing !== null && <ExpenseViewDialog id={viewing} onHide={() => setViewing(null)} />}
      <ReasonDialog show={!!deleting} title={`Delete entry ${deleting?.entryNumber ?? ''}`} confirmText="Delete"
        message="The entry stops counting in totals, the ledger and reports, but stays in the history and can be restored."
        onHide={() => setDeleting(null)}
        onConfirm={async (why) => {
          try { done((await financeService.deleteExpense(deleting!.id, why)).message); } catch (x) { flash.error(isApiError(x) ? x.message : 'Could not delete.'); }
          setDeleting(null);
        }} />
    </>
  );
}

function Categories() {
  const flash = useFlash();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApiQuery(() => financeService.categories(), []);
  const [name, setName] = useState('');
  const [type, setType] = useState<TransactionType>('Debit');
  const [editing, setEditing] = useState<ExpenseCategory | null>(null);
  const [formError, setFormError] = useState('');

  const run = async (action: () => Promise<{ message: string | null }>) => {
    setFormError('');
    try {
      const r = await action();
      if (r.message) flash.success(r.message);
      reload();
      return true;
    } catch (e) {
      setFormError(isApiError(e) ? e.message : 'The category could not be saved.');
      return false;
    }
  };

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  return (
    <>
      <form className="row g-2 align-items-end mb-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => (editing
          ? financeService.updateCategory(editing.id, { name, defaultType: type, isActive: editing.isActive })
          : financeService.createCategory({ name, defaultType: type })))) { setName(''); setType('Debit'); setEditing(null); }
      }}>
        <div className="col-md-5"><label htmlFor="catName" className="form-label small text-muted mb-1">{editing ? `Rename "${editing.name}"` : 'New category'}</label>
          <input id="catName" className="form-control" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Umpire Fees" /></div>
        <div className="col-md-3"><label htmlFor="catType" className="form-label small text-muted mb-1">Usually</label>
          <select id="catType" className="form-select" value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
            <option value="Debit">Debit (expense)</option><option value="Credit">Credit (income)</option>
          </select></div>
        <div className="col-md-4 d-flex gap-2">
          <button type="submit" className="btn btn-primary"><i className="bi bi-check2"></i> {editing ? 'Save' : 'Add category'}</button>
          {editing && <button type="button" className="btn btn-light" onClick={() => { setEditing(null); setName(''); setType('Debit'); }}>Cancel</button>}
        </div>
        {formError && <div className="col-12"><div className="alert alert-danger py-2 mb-0 small">{formError}</div></div>}
      </form>
      <DataTable<ExpenseCategory>
        id="categoriesTable" rows={data ?? []} rowKey={(c) => c.id} initialSort={{ key: 'name' }}
        rowClassName={(c) => (c.isActive ? '' : 'text-muted')}
        columns={[
          { key: 'name', label: 'Category', render: (c) => <>{c.name}{!c.isActive && <span className="badge bg-secondary ms-1">Inactive</span>}</> },
          { key: 'defaultType', label: 'Usually', render: (c) => (c.defaultType === 'Debit' ? 'Debit (expense)' : 'Credit (income)') },
          { key: 'entryCount', label: 'Entries', align: 'end' },
          { key: 'actions', label: '', sortable: false, align: 'end', render: (c) => (
            <>
              <button type="button" className="btn btn-sm btn-outline-primary me-1" title="Rename" onClick={() => { setEditing(c); setName(c.name); setType(c.defaultType); }}><i className="bi bi-pencil"></i></button>
              <button type="button" className="btn btn-sm btn-outline-secondary me-1" title={c.isActive ? 'Deactivate' : 'Activate'}
                onClick={() => void run(() => financeService.updateCategory(c.id, { name: c.name, defaultType: c.defaultType, isActive: !c.isActive }))}>
                <i className={`bi ${c.isActive ? 'bi-pause-circle' : 'bi-play-circle'}`}></i>
              </button>
              <button type="button" className="btn btn-sm btn-outline-danger" title="Delete" disabled={c.entryCount > 0}
                onClick={async () => { if (await confirm({ message: `Delete category "${c.name}"?`, confirmText: 'Delete' })) await run(() => financeService.deleteCategory(c.id)); }}>
                <i className="bi bi-trash"></i>
              </button>
            </>
          ) },
        ]}
      />
      <p className="small text-muted mb-0">A category that has entries can't be deleted; deactivate it to hide it from new entries.</p>
    </>
  );
}
