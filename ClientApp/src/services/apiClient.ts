import axios from 'axios';
import { toApiError } from '../utils/errors';

/**
 * The single Axios instance used by every service.
 * - Same-origin cookie authentication (the HttpOnly auth cookie is sent automatically).
 * - CSRF: Axios copies the XSRF-TOKEN cookie into the X-XSRF-TOKEN header on same-origin requests,
 *   which ASP.NET Core's antiforgery check expects on POST/PUT/DELETE.
 * - Errors are converted to ApiError, so pages handle one shape.
 */
export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  withCredentials: true,
  xsrfCookieName: 'XSRF-TOKEN',
  xsrfHeaderName: 'X-XSRF-TOKEN',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
  timeout: 30000,
});

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Registered by AuthProvider: called when any request comes back 401 (session expired). */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler;
}

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const url: string = error?.config?.url ?? '';
    const isAuthCall = url.startsWith('/auth/');
    if (error?.response?.status === 401 && !isAuthCall && onUnauthorized) onUnauthorized();
    return Promise.reject(toApiError(error));
  },
);

/** Drops empty values so URLs stay clean (e.g. no "search=" when nothing was typed). */
export function cleanParams(params: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v as string | number;
  }
  return out;
}
