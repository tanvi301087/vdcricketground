import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Spinner } from '../components/common/Feedback';
import { useAuth } from '../context/AuthContext';

/**
 * Protected route: only logged-in users with one of the roles may see the page.
 * Others go to the login page and come back afterwards (returnUrl), as with the old [Authorize] filter.
 * The server enforces the same rule on every API call; this only controls what the UI shows.
 */
export function RequireAuth({ roles, children }: { roles: string[]; children: ReactNode }) {
  const { status, hasRole } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Spinner label="Checking your session…" />;

  if (status !== 'authenticated' || !hasRole(...roles)) {
    const returnUrl = location.pathname + location.search;
    const query = returnUrl === '/' ? '' : `?returnUrl=${encodeURIComponent(returnUrl)}`;
    return <Navigate to={`/login${query}`} replace />;
  }

  return <>{children}</>;
}

/** Only local paths are accepted as returnUrl (same as Url.IsLocalUrl), so the login page can't redirect off-site. */
export function safeReturnUrl(value: string | null): string {
  if (!value) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  return value;
}
