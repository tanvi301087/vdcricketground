import axios from 'axios';

/**
 * A failed API call in one predictable shape.
 * - fieldErrors: messages per form field (camelCase), from ASP.NET ValidationProblemDetails
 * - formErrors: messages for the whole form (e.g. booking conflicts), the old "validation summary"
 * - message: one human-readable line for alerts
 */
export interface ApiError {
  status: number;
  message: string;
  fieldErrors: Record<string, string[]>;
  formErrors: string[];
}

const NETWORK_MESSAGE = 'Cannot reach the server. Please check your connection and try again.';
const GENERIC_MESSAGE = 'Something went wrong while processing your request. Please try again.';

/** "MobileNumber" / "$.mobileNumber" / "model.StartDate" → "mobileNumber" / "startDate". */
export function normalizeFieldName(key: string): string {
  let k = key.replace(/^\$\.?/, '');
  if (k.includes('.')) k = k.substring(k.lastIndexOf('.') + 1);
  return k.length ? k.charAt(0).toLowerCase() + k.slice(1) : k;
}

interface ProblemDetails {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
}

export function toApiError(error: unknown): ApiError {
  if (isApiError(error)) return error;

  if (axios.isAxiosError(error)) {
    if (!error.response) return { status: 0, message: NETWORK_MESSAGE, fieldErrors: {}, formErrors: [] };

    const status = error.response.status;
    const body = error.response.data as ProblemDetails | undefined;
    const fieldErrors: Record<string, string[]> = {};
    const formErrors: string[] = [];

    if (body && typeof body === 'object' && body.errors) {
      for (const [key, messages] of Object.entries(body.errors)) {
        const name = normalizeFieldName(key);
        if (name === '') formErrors.push(...messages);
        else fieldErrors[name] = [...(fieldErrors[name] ?? []), ...messages];
      }
    }

    const message =
      formErrors[0] ??
      (body && typeof body === 'object' ? body.detail : undefined) ??
      (status === 404 ? 'The requested record was not found.' : undefined) ??
      (status === 401 ? 'Your session has ended. Please log in again.' : undefined) ??
      (Object.keys(fieldErrors).length ? 'Please correct the highlighted fields.' : GENERIC_MESSAGE);

    return { status, message, fieldErrors, formErrors };
  }

  return { status: 0, message: GENERIC_MESSAGE, fieldErrors: {}, formErrors: [] };
}

export function isApiError(value: unknown): value is ApiError {
  return typeof value === 'object' && value !== null && 'fieldErrors' in value && 'formErrors' in value && 'status' in value;
}
