import { Link } from 'react-router';
import type { BookingStatus } from '../../types/api';
import type { ApiError } from '../../utils/errors';
import { statusBadgeClass } from '../../utils/format';
import { useFlash } from '../../context/FlashContext';
import { useLocation } from 'react-router';

export function StatusBadge({ status, className = '' }: { status: BookingStatus; className?: string }) {
  return <span className={`${statusBadgeClass(status)} ${className}`.trim()}>{status}</span>;
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="text-center p-5" role="status">
      <div className="spinner-border text-primary" aria-hidden="true"></div>
      <div className="visually-hidden">{label}</div>
    </div>
  );
}

/** Error panel with a retry button. 404 shows the "not found" panel. */
export function ErrorPanel({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  if (error.status === 404) return <NotFoundPanel />;
  return (
    <div className="alert alert-danger d-flex align-items-center gap-2" role="alert">
      <i className="bi bi-exclamation-triangle-fill"></i>
      <span className="flex-grow-1">{error.message}</span>
      {onRetry && (
        <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function NotFoundPanel() {
  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body text-center py-5">
        <i className="bi bi-question-octagon text-secondary display-4"></i>
        <h2 className="h4 mt-3">Page not found</h2>
        <p className="text-muted">The page or record you are looking for does not exist or has been removed.</p>
        <Link to="/" className="btn btn-primary">
          Back to Dashboard
        </Link>
      </div>
    </div>
  );
}

/** Form-level messages (asp-validation-summary="ModelOnly"). */
export function FormErrorSummary({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="alert alert-danger" role="alert">
      <ul className="mb-0">
        {errors.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
    </div>
  );
}

/** Field message under an input (asp-validation-for). */
export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="text-danger small d-block">{message}</span>;
}

/** Success / error message for the current page (TempData replacement). */
export function FlashAlert() {
  const { message, dismiss } = useFlash();
  const location = useLocation();
  if (!message || message.path !== location.pathname + location.search) return null;
  const isSuccess = message.type === 'success';
  return (
    <div className={`alert alert-${isSuccess ? 'success' : 'danger'} alert-dismissible fade show no-print`} role="alert" key={message.id}>
      <i className={`bi ${isSuccess ? 'bi-check-circle-fill' : 'bi-exclamation-triangle-fill'} me-1`}></i> {message.text}
      <button type="button" className="btn-close" aria-label="Close" onClick={dismiss}></button>
    </div>
  );
}
