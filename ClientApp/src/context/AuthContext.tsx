import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { setUnauthorizedHandler } from '../services/apiClient';
import { authService } from '../services/authService';
import type { User } from '../types/api';
import { useFlash } from './FlashContext';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  login: (userNameOrEmail: string, password: string, rememberMe: boolean) => Promise<User>;
  logout: () => Promise<void>;
  hasRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Session state for the SPA. The session itself is the server's HttpOnly cookie (8 h sliding);
 * this context only remembers who is logged in so the UI can render.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const navigate = useNavigate();
  const location = useLocation();
  const { success: flashSuccess } = useFlash();

  // Restore the session after a page refresh (also issues the CSRF cookie).
  useEffect(() => {
    let active = true;
    authService
      .me()
      .then((u) => active && (setUser(u), setStatus('authenticated')))
      .catch(() => active && (setUser(null), setStatus('anonymous')));
    return () => {
      active = false;
    };
  }, []);

  // Any API call returning 401 (expired session): back to login, then return to this page.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setStatus('anonymous');
      const returnUrl = location.pathname + location.search;
      navigate(`/login?returnUrl=${encodeURIComponent(returnUrl)}`, { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate, location.pathname, location.search]);

  const login = useCallback(async (userNameOrEmail: string, password: string, rememberMe: boolean) => {
    // The CSRF token is tied to who the server thinks you are. After a session expires the browser still
    // holds the old user's token, so ask for a fresh (anonymous) one first; /auth/me always issues one.
    await authService.me().catch(() => undefined);
    const u = await authService.login(userNameOrEmail, password, rememberMe);
    setUser(u);
    setStatus('authenticated');
    return u;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setStatus('anonymous');
      flashSuccess('You have been logged out.', '/login');
      navigate('/login', { replace: true });
    }
  }, [flashSuccess, navigate]);

  const hasRole = useCallback((...roles: string[]) => !!user && roles.some((r) => user.roles.includes(r)), [user]);

  const value = useMemo(() => ({ user, status, login, logout, hasRole }), [user, status, login, logout, hasRole]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
