import { apiClient, cleanParams } from './apiClient';
import type {
  AuditEntry, CommandResponse, ExpenseCategory, FinanceEntry, FinanceEntryInput, FinanceEntryList, FinanceOptions, FinanceReport,
  GroundType, Ledger, PaymentInput, PaymentResult, PaymentStatusKey, PendingList, TransactionType,
} from '../types/api';

export interface PendingQuery { search?: string | null; groundType?: GroundType | null; paymentStatus?: PaymentStatusKey | null; from?: string | null; to?: string | null }
export interface ExpenseQuery { from?: string | null; to?: string | null; categoryId?: number | null; type?: TransactionType | null; mode?: string | null; search?: string | null; includeDeleted?: boolean }
export interface LedgerQuery { from?: string | null; to?: string | null; category?: string | null; type?: TransactionType | null; customerId?: number | null; bookingId?: number | null }
export interface FinanceReportQuery {
  type: string; from?: string | null; to?: string | null; categoryId?: string | null; groundType?: string | null; receivedBy?: string | null;
  mode?: string | null; transactionType?: string | null; paymentStatus?: string | null; search?: string | null;
}

/** A new id for each form submission, so a double-click or retry can't save the same money twice. */
export const newRequestId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Downloads a file response (Excel / PDF) with the name the server gives it. */
async function download(url: string, params: Record<string, unknown>) {
  const response = await apiClient.get<Blob>(url, { params: cleanParams(params), responseType: 'blob' });
  const disposition = String(response.headers['content-disposition'] ?? '');
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
  const fileName = decodeURIComponent(match?.[1] ?? match?.[2] ?? 'report');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(response.data);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export const financeService = {
  options: () => apiClient.get<FinanceOptions>('/finance-options').then((r) => r.data),

  // Payments
  pending: (q: PendingQuery) => apiClient.get<PendingList>('/payments/pending', { params: cleanParams({ ...q }) }).then((r) => r.data),
  receive: (bookingId: number, input: PaymentInput) =>
    apiClient.post<CommandResponse<PaymentResult>>(`/bookings/${bookingId}/payments`, input).then((r) => r.data),
  refund: (bookingId: number, input: PaymentInput) =>
    apiClient.post<CommandResponse<PaymentResult>>(`/bookings/${bookingId}/refunds`, input).then((r) => r.data),
  updatePayment: (paymentId: number, input: PaymentInput) =>
    apiClient.put<CommandResponse<PaymentResult>>(`/payments/${paymentId}`, input).then((r) => r.data),
  voidPayment: (paymentId: number, reason: string) =>
    apiClient.post<CommandResponse<PaymentResult>>(`/payments/${paymentId}/void`, { reason }).then((r) => r.data),
  paymentHistory: (paymentId: number) => apiClient.get<AuditEntry[]>(`/payments/${paymentId}/history`).then((r) => r.data),

  // Expense categories and entries
  categories: () => apiClient.get<ExpenseCategory[]>('/expense-categories').then((r) => r.data),
  createCategory: (input: { name: string; defaultType: TransactionType }) =>
    apiClient.post<CommandResponse<ExpenseCategory>>('/expense-categories', input).then((r) => r.data),
  updateCategory: (id: number, input: { name: string; defaultType: TransactionType; isActive: boolean }) =>
    apiClient.put<CommandResponse<ExpenseCategory>>(`/expense-categories/${id}`, input).then((r) => r.data),
  deleteCategory: (id: number) => apiClient.delete<CommandResponse<ExpenseCategory>>(`/expense-categories/${id}`).then((r) => r.data),
  expenses: (q: ExpenseQuery) => apiClient.get<FinanceEntryList>('/expenses', { params: cleanParams({ ...q }) }).then((r) => r.data),
  expense: (id: number) => apiClient.get<{ entry: FinanceEntry; history: AuditEntry[] }>(`/expenses/${id}`).then((r) => r.data),
  createExpense: (input: FinanceEntryInput) => apiClient.post<CommandResponse<FinanceEntry>>('/expenses', input).then((r) => r.data),
  updateExpense: (id: number, input: FinanceEntryInput) => apiClient.put<CommandResponse<FinanceEntry>>(`/expenses/${id}`, input).then((r) => r.data),
  deleteExpense: (id: number, reason: string) =>
    apiClient.delete<CommandResponse<FinanceEntry>>(`/expenses/${id}`, { data: { reason } }).then((r) => r.data),
  restoreExpense: (id: number) => apiClient.post<CommandResponse<FinanceEntry>>(`/expenses/${id}/restore`).then((r) => r.data),

  // Ledger and financial reports
  ledger: (q: LedgerQuery) => apiClient.get<Ledger>('/ledger', { params: cleanParams({ ...q }) }).then((r) => r.data),
  exportLedger: (q: LedgerQuery, format: 'xlsx' | 'pdf') => download('/ledger/export', { ...q, format: format === 'pdf' ? 'pdf' : null }),
  report: (q: FinanceReportQuery) => apiClient.get<FinanceReport>('/finance-reports', { params: cleanParams({ ...q }) }).then((r) => r.data),
  exportReport: (q: FinanceReportQuery, format: 'xlsx' | 'pdf') => download('/finance-reports/export', { ...q, format: format === 'pdf' ? 'pdf' : null }),
};
