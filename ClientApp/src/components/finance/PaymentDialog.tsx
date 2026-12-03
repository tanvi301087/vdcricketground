import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { financeService, newRequestId } from '../../services/financeService';
import { PAYMENT_MODES, type Payment, type PaymentInput, type PaymentMode, type PaymentResult } from '../../types/api';
import { isValidIsoDate, todayIso } from '../../utils/dates';
import { isApiError } from '../../utils/errors';
import { applyServerErrors } from '../../utils/forms';
import { money } from '../../utils/format';
import { FieldError, FormErrorSummary } from '../common/Feedback';

/** Which money the dialog records. */
export type PaymentDialogMode = 'receive' | 'refund' | 'edit';

export interface PaymentTarget {
  bookingId: number;
  bookingNumber: string;
  customerName: string;
  totalAmount: number;
  receivedAmount: number;
  pendingAmount: number;
}

const FIELDS = ['amount', 'paymentDate', 'paymentMode', 'referenceNumber', 'receivedBy', 'notes'] as const;

function schema(max: number | null, refund: boolean) {
  return z.object({
    amount: z.string()
      .refine((v) => v.trim() !== '', 'Please enter the amount.')
      .refine((v) => v.trim() === '' || Number(v) > 0, 'Amount must be greater than zero.')
      .refine((v) => max === null || !(Number(v) > max), refund
        ? `A refund cannot be more than the amount received (${money(max ?? 0)}).`
        : `Amount cannot be more than the pending amount (${money(max ?? 0)}).`),
    paymentDate: z.string().refine(isValidIsoDate, 'Please enter a valid payment date.'),
    paymentMode: z.string().refine((v) => PAYMENT_MODES.some((m) => m.value === v), 'Please select the payment mode.'),
    referenceNumber: z.string().max(100, 'The reference number can be at most 100 characters.'),
    receivedBy: z.string()
      .refine((v) => v.trim() !== '', refund ? 'Please enter who paid out the refund.' : 'Please enter who received the payment.')
      .refine((v) => v.length <= 100, 'The name can be at most 100 characters.'),
    notes: z.string().max(500, 'Notes can be at most 500 characters.'),
  });
}
type Values = z.infer<ReturnType<typeof schema>>;

/**
 * Receive a pending payment (partial or full), record a refund, or correct an existing payment.
 * Each submit carries one request id, so the same payment can't be saved twice.
 */
export function PaymentDialog({ show, mode, target, payment, onHide, onSaved }: {
  show: boolean;
  mode: PaymentDialogMode;
  target: PaymentTarget;
  payment?: Payment | null;
  onHide: () => void;
  onSaved: (result: PaymentResult, message: string | null) => void;
}) {
  const refund = mode === 'refund' || (mode === 'edit' && payment?.kind === 'Refund');
  // Upper limit shown before saving (the server checks again with the latest figures).
  const max = mode === 'receive' ? target.pendingAmount : mode === 'refund' ? target.receivedAmount : null;
  const resolver = useMemo(() => zodResolver(schema(max, refund)), [max, refund]);
  const [requestId] = useState(newRequestId);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  // After a new payment or refund is saved, the dialog offers its receipt before closing.
  const [saved, setSaved] = useState<{ result: PaymentResult; message: string | null } | null>(null);

  const defaults: Values = mode === 'edit' && payment
    ? {
        amount: payment.amount.toFixed(2), paymentDate: payment.paymentDate, paymentMode: payment.paymentMode,
        referenceNumber: payment.referenceNumber ?? '', receivedBy: payment.receivedBy, notes: payment.notes ?? '',
      }
    : { amount: mode === 'receive' ? target.pendingAmount.toFixed(2) : '', paymentDate: todayIso(), paymentMode: 'Cash', referenceNumber: '', receivedBy: '', notes: '' };

  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Values>({ resolver, defaultValues: defaults });

  const submit = async (v: Values) => {
    setFormErrors([]);
    const input: PaymentInput = {
      amount: Number(v.amount), paymentDate: v.paymentDate, paymentMode: v.paymentMode as PaymentMode,
      referenceNumber: v.referenceNumber.trim() || null, receivedBy: v.receivedBy.trim(), notes: v.notes.trim() || null, requestId,
    };
    try {
      const r = mode === 'receive' ? await financeService.receive(target.bookingId, input)
        : mode === 'refund' ? await financeService.refund(target.bookingId, input)
          : await financeService.updatePayment(payment!.id, input);
      if (mode === 'edit') onSaved(r.data, r.message);
      else setSaved({ result: r.data, message: r.message });
    } catch (e) {
      if (isApiError(e)) setFormErrors(applyServerErrors(e, setError, FIELDS));
    }
  };

  const title = mode === 'receive' ? 'Receive Payment' : mode === 'refund' ? 'Record Refund' : `Edit Payment ${payment?.receiptNumber ?? ''}`;
  const cls = (name: keyof Values, base = 'form-control') => `${base} ${errors[name] ? 'is-invalid' : ''}`;

  if (saved) {
    const p = saved.result.payment;
    const finish = () => onSaved(saved.result, saved.message);
    return (
      <Modal show={show} onHide={finish} centered>
        <Modal.Header closeButton><Modal.Title as="h5"><i className="bi bi-check-circle-fill text-success"></i> {refund ? 'Refund recorded' : 'Payment received'}</Modal.Title></Modal.Header>
        <Modal.Body className="text-center" id="paymentSaved">
          <div className="fs-4 fw-semibold">{money(p.amount)}</div>
          <div className="text-muted small mb-3">Receipt {p.receiptNumber} · {target.bookingNumber} · {target.customerName}</div>
          <a href={`/api/payments/${p.id}/receipt`} target="_blank" rel="noopener" className="btn btn-primary" id="paymentReceipt">
            <i className="bi bi-printer"></i> Print / share receipt
          </a>
        </Modal.Body>
        <Modal.Footer><Button variant="light" onClick={finish} id="paymentDone">Done</Button></Modal.Footer>
      </Modal>
    );
  }

  return (
    <Modal show={show} onHide={onHide} centered>
      <form onSubmit={handleSubmit(submit)} noValidate id="paymentForm">
        <Modal.Header closeButton>
          <Modal.Title as="h5">
            <i className={`bi ${refund ? 'bi-arrow-counterclockwise text-danger' : 'bi-cash-coin text-success'}`}></i> {title}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <div className="small bg-light rounded p-2 mb-3">
            <strong>{target.bookingNumber}</strong> · {target.customerName}
            <div className="d-flex flex-wrap gap-3 mt-1">
              <span>Total <strong>{money(target.totalAmount)}</strong></span>
              <span className="text-success">Received <strong>{money(target.receivedAmount)}</strong></span>
              <span className="text-danger">Pending <strong>{money(target.pendingAmount)}</strong></span>
            </div>
          </div>
          <FormErrorSummary errors={formErrors} />
          <div className="row g-3">
            <div className="col-6">
              <label htmlFor="payAmount" className="form-label required">{refund ? 'Refund Amount (₹)' : 'Amount (₹)'}</label>
              <input id="payAmount" type="number" step="0.01" min="0" className={cls('amount')} {...register('amount')} />
              <FieldError message={errors.amount?.message} />
            </div>
            <div className="col-6">
              <label htmlFor="payDate" className="form-label required">{refund ? 'Refund Date' : 'Payment Date'}</label>
              <input id="payDate" type="date" className={cls('paymentDate')} {...register('paymentDate')} />
              <FieldError message={errors.paymentDate?.message} />
            </div>
            <div className="col-6">
              <label htmlFor="payMode" className="form-label required">Payment Mode</label>
              <select id="payMode" className={cls('paymentMode', 'form-select')} {...register('paymentMode')}>
                {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
              <FieldError message={errors.paymentMode?.message} />
            </div>
            <div className="col-6">
              <label htmlFor="payRef" className="form-label">Reference No.</label>
              <input id="payRef" className={cls('referenceNumber')} maxLength={100} placeholder="UPI / cheque no." {...register('referenceNumber')} />
              <FieldError message={errors.referenceNumber?.message} />
            </div>
            <div className="col-12">
              <label htmlFor="payReceivedBy" className="form-label required">{refund ? 'Paid Out By' : 'Payment Received By'}</label>
              <input id="payReceivedBy" className={cls('receivedBy')} maxLength={100} placeholder="Name" {...register('receivedBy')} />
              <FieldError message={errors.receivedBy?.message} />
            </div>
            <div className="col-12">
              <label htmlFor="payNotes" className="form-label">Notes</label>
              <input id="payNotes" className={cls('notes')} maxLength={500} {...register('notes')} />
              <FieldError message={errors.notes?.message} />
            </div>
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={onHide}>Close</Button>
          <Button type="submit" variant={refund ? 'danger' : 'success'} disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner-border spinner-border-sm me-1"></span> : <i className="bi bi-check2-circle"></i>}{' '}
            {mode === 'edit' ? 'Save changes' : refund ? 'Record refund' : 'Receive payment'}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

/** Asks for a reason (void a payment, delete an expense). */
export function ReasonDialog({ show, title, message, confirmText, onHide, onConfirm }: {
  show: boolean; title: string; message: string; confirmText: string; onHide: () => void; onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal show={show} onHide={onHide} centered>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!reason.trim()) { setError('Please enter a reason.'); return; }
        setBusy(true);
        try { await onConfirm(reason.trim()); setReason(''); setError(''); } finally { setBusy(false); }
      }}>
        <Modal.Header closeButton><Modal.Title as="h5" className="text-danger">{title}</Modal.Title></Modal.Header>
        <Modal.Body>
          <p>{message}</p>
          <label htmlFor="reasonText" className="form-label required">Reason</label>
          <input id="reasonText" className={`form-control ${error ? 'is-invalid' : ''}`} maxLength={200} value={reason}
            onChange={(e) => { setReason(e.target.value); setError(''); }} />
          {error && <div className="invalid-feedback d-block">{error}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={onHide}>Close</Button>
          <Button type="submit" variant="danger" disabled={busy}>{confirmText}</Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
