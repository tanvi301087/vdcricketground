import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { financeService, newRequestId } from '../../services/financeService';
import { useApiQuery } from '../../hooks/useApiQuery';
import { PAYMENT_MODES, type ExpenseCategory, type FinanceEntry, type PaymentMode, type TransactionType } from '../../types/api';
import { isValidIsoDate, todayIso } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { applyServerErrors } from '../../utils/forms';
import { date, dateTimeText, money } from '../../utils/format';
import { FieldError, FormErrorSummary } from '../common/Feedback';

const FIELDS = ['entryDate', 'categoryId', 'description', 'amount', 'transactionType', 'paymentMode', 'referenceNumber', 'notes'] as const;

const schema = z.object({
  entryDate: z.string().refine(isValidIsoDate, 'Please enter a valid entry date.'),
  categoryId: z.string().min(1, 'Please select the expense type.'),
  description: z.string().refine((v) => v.trim() !== '', 'Please enter a description.').refine((v) => v.length <= 200, 'The description can be at most 200 characters.'),
  amount: z.string().refine((v) => v.trim() !== '', 'Please enter the amount.').refine((v) => v.trim() === '' || Number(v) > 0, 'Amount must be greater than zero.'),
  transactionType: z.enum(['Debit', 'Credit']),
  paymentMode: z.string().refine((v) => PAYMENT_MODES.some((m) => m.value === v), 'Please select the payment mode.'),
  referenceNumber: z.string().max(100, 'The reference number can be at most 100 characters.'),
  notes: z.string().max(500, 'Notes can be at most 500 characters.'),
});
type Values = z.infer<typeof schema>;

/** Add or edit an expense / other income entry. */
export function ExpenseDialog({ entry, categories, onHide, onSaved }: {
  entry: FinanceEntry | null;
  categories: ExpenseCategory[];
  onHide: () => void;
  onSaved: (message: string | null) => void;
}) {
  const [requestId] = useState(newRequestId);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const firstActive = categories.find((c) => c.isActive);
  const { register, handleSubmit, setError, setValue, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: entry
      ? {
          entryDate: entry.entryDate, categoryId: String(entry.categoryId), description: entry.description, amount: entry.amount.toFixed(2),
          transactionType: entry.transactionType, paymentMode: entry.paymentMode, referenceNumber: entry.referenceNumber ?? '', notes: entry.notes ?? '',
        }
      : { entryDate: todayIso(), categoryId: '', description: '', amount: '', transactionType: firstActive?.defaultType ?? 'Debit', paymentMode: 'Cash', referenceNumber: '', notes: '' },
  });

  const category = register('categoryId', {
    // A category suggests Debit or Credit (e.g. Other Income → Credit); the admin can still change it.
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
      const c = categories.find((x) => String(x.id) === e.target.value);
      if (c && !entry) setValue('transactionType', c.defaultType);
    },
  });

  const submit = async (v: Values) => {
    setFormErrors([]);
    const input = {
      entryDate: v.entryDate, categoryId: Number(v.categoryId), description: v.description.trim(), amount: Number(v.amount),
      transactionType: v.transactionType as TransactionType, paymentMode: v.paymentMode as PaymentMode,
      referenceNumber: v.referenceNumber.trim() || null, notes: v.notes.trim() || null, requestId,
    };
    try {
      const r = entry ? await financeService.updateExpense(entry.id, input) : await financeService.createExpense(input);
      onSaved(r.message);
    } catch (e) {
      if (isApiError(e)) setFormErrors(applyServerErrors(e, setError, FIELDS));
    }
  };
  const cls = (name: keyof Values, base = 'form-control') => `${base} ${errors[name] ? 'is-invalid' : ''}`;
  const usable = categories.filter((c) => c.isActive || c.id === entry?.categoryId);

  return (
    <Modal show onHide={onHide} centered size="lg">
      <form onSubmit={handleSubmit(submit)} noValidate id="expenseForm">
        <Modal.Header closeButton>
          <Modal.Title as="h5"><i className="bi bi-receipt"></i> {entry ? `Edit Entry ${entry.entryNumber}` : 'New Expense / Income Entry'}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <FormErrorSummary errors={formErrors} />
          <div className="row g-3">
            <div className="col-6 col-md-4">
              <label htmlFor="EntryDate" className="form-label required">Entry Date</label>
              <input id="EntryDate" type="date" className={cls('entryDate')} {...register('entryDate')} />
              <FieldError message={errors.entryDate?.message} />
            </div>
            <div className="col-6 col-md-4">
              <label htmlFor="CategoryId" className="form-label required">Expense Type</label>
              <select id="CategoryId" className={cls('categoryId', 'form-select')} {...category}>
                <option value="">-- Select --</option>
                {usable.map((c) => <option key={c.id} value={String(c.id)}>{c.name}{c.isActive ? '' : ' (inactive)'}</option>)}
              </select>
              <FieldError message={errors.categoryId?.message} />
            </div>
            <div className="col-md-4">
              <span className="form-label d-block required">Transaction Type</span>
              <div className="btn-group w-100" role="group" aria-label="Transaction type">
                <input type="radio" className="btn-check" id="typeDebit" value="Debit" {...register('transactionType')} />
                <label className="btn btn-outline-danger" htmlFor="typeDebit">Debit (money out)</label>
                <input type="radio" className="btn-check" id="typeCredit" value="Credit" {...register('transactionType')} />
                <label className="btn btn-outline-success" htmlFor="typeCredit">Credit (money in)</label>
              </div>
            </div>
            <div className="col-md-8">
              <label htmlFor="Description" className="form-label required">Description</label>
              <input id="Description" className={cls('description')} maxLength={200} placeholder="e.g. Electricity bill for November" {...register('description')} />
              <FieldError message={errors.description?.message} />
            </div>
            <div className="col-md-4">
              <label htmlFor="Amount" className="form-label required">Amount (₹)</label>
              <input id="Amount" type="number" step="0.01" min="0" className={cls('amount')} {...register('amount')} />
              <FieldError message={errors.amount?.message} />
            </div>
            <div className="col-6 col-md-4">
              <label htmlFor="PaymentMode" className="form-label required">Payment Mode</label>
              <select id="PaymentMode" className={cls('paymentMode', 'form-select')} {...register('paymentMode')}>
                {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="col-6 col-md-4">
              <label htmlFor="ReferenceNumber" className="form-label">Reference No.</label>
              <input id="ReferenceNumber" className={cls('referenceNumber')} maxLength={100} {...register('referenceNumber')} />
              <FieldError message={errors.referenceNumber?.message} />
            </div>
            <div className="col-md-4">
              <label htmlFor="Notes" className="form-label">Notes</label>
              <input id="Notes" className={cls('notes')} maxLength={500} {...register('notes')} />
              <FieldError message={errors.notes?.message} />
            </div>
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={onHide}>Close</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-check2-circle"></i>} Save entry
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

/** Read-only view of an entry with its change history (audit trail). */
export function ExpenseViewDialog({ id, onHide }: { id: number; onHide: () => void }) {
  const { data } = useApiQuery(() => financeService.expense(id), [id]);
  const e = data?.entry;
  return (
    <Modal show onHide={onHide} centered size="lg">
      <Modal.Header closeButton><Modal.Title as="h5"><i className="bi bi-receipt"></i> Entry {e?.entryNumber ?? ''}</Modal.Title></Modal.Header>
      <Modal.Body>
        {!e ? <div className="text-center p-4"><span className="spinner-border text-primary"></span></div> : (
          <>
            <dl className="row small">
              <dt className="col-4 col-md-3 text-muted fw-normal">Date</dt><dd className="col-8 col-md-9">{date(e.entryDate)}</dd>
              <dt className="col-4 col-md-3 text-muted fw-normal">Type</dt><dd className="col-8 col-md-9">{e.categoryName} · <strong className={e.transactionType === 'Debit' ? 'text-danger' : 'text-success'}>{e.transactionType}</strong></dd>
              <dt className="col-4 col-md-3 text-muted fw-normal">Description</dt><dd className="col-8 col-md-9">{e.description}</dd>
              <dt className="col-4 col-md-3 text-muted fw-normal">Amount</dt><dd className="col-8 col-md-9 fw-semibold">{money(e.amount)}</dd>
              <dt className="col-4 col-md-3 text-muted fw-normal">Mode</dt><dd className="col-8 col-md-9">{e.paymentModeText}{e.referenceNumber ? ` · Ref ${e.referenceNumber}` : ''}</dd>
              <dt className="col-4 col-md-3 text-muted fw-normal">Notes</dt><dd className="col-8 col-md-9">{e.notes ?? '-'}</dd>
              {e.isDeleted && <><dt className="col-4 col-md-3 text-danger fw-normal">Deleted</dt><dd className="col-8 col-md-9 text-danger">{e.deletedAt && dateTimeText(e.deletedAt)} by {e.deletedBy}: {e.deletedReason}</dd></>}
            </dl>
            <h6 className="section-title">History</h6>
            <ul className="list-group list-group-flush small">
              {data.history.map((h, i) => (
                <li key={i} className="list-group-item px-0">
                  <strong>{h.action}</strong> · {dateTimeText(h.at)} · {h.by}
                  {h.action === 'Update' && h.changes.length > 0 && (
                    <ul className="mb-0">{h.changes.map((c) => <li key={c.field}>{c.field}: <del>{c.before || '—'}</del> → {c.after || '—'}</li>)}</ul>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Modal.Body>
      <Modal.Footer><Button variant="light" onClick={onHide}>Close</Button></Modal.Footer>
    </Modal>
  );
}
