import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

export type FlashType = 'success' | 'error';

export interface FlashMessage {
  type: FlashType;
  text: string;
  /** Exact page (path + query string) the message is shown on, e.g. "/customers" or "/bookings/new?customerId=5". */
  path: string;
  id: number;
}

interface FlashContextValue {
  message: FlashMessage | null;
  /** Shows a green message on `path` (default: the current page). Call just before navigate(path) with the same URL. */
  success: (text: string, path?: string) => void;
  /** Shows a red message on `path` (default: the current page). */
  error: (text: string, path?: string) => void;
  dismiss: () => void;
}

const FlashContext = createContext<FlashContextValue | null>(null);

/**
 * Replacement for the old TempData["Success"] / TempData["Error"] messages:
 * a message is attached to the page the admin is sent to, shown there once,
 * and cleared when they move to another page.
 */
export function FlashProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<FlashMessage | null>(null);
  const location = useLocation();
  const counter = useRef(0);
  const shownAt = useRef<string | null>(null);

  const here = location.pathname + location.search;

  // Latest URL for the default target, read when a message is shown (keeps the actions stable).
  const currentPath = useRef(here);
  useEffect(() => {
    currentPath.current = here;
  }, [here]);

  // Stable functions: components can list them as effect dependencies without re-running the effect
  // every time a message appears.
  const show = useCallback((type: FlashType, text: string, path?: string) => {
    shownAt.current = null;
    setMessage({ type, text, path: path ?? currentPath.current, id: ++counter.current });
  }, []);
  const success = useCallback((text: string, path?: string) => show('success', text, path), [show]);
  const error = useCallback((text: string, path?: string) => show('error', text, path), [show]);
  const dismiss = useCallback(() => setMessage(null), []);

  // Clear after the admin leaves the page where the message was shown.
  useEffect(() => {
    if (!message) return;
    if (here === message.path) {
      if (shownAt.current === null) shownAt.current = here;
    } else if (shownAt.current !== null) {
      setMessage(null);
    }
  }, [here, message]);

  const value = useMemo<FlashContextValue>(
    () => ({ message, success, error, dismiss }),
    [message, success, error, dismiss],
  );

  return <FlashContext.Provider value={value}>{children}</FlashContext.Provider>;
}

export function useFlash(): FlashContextValue {
  const ctx = useContext(FlashContext);
  if (!ctx) throw new Error('useFlash must be used inside FlashProvider');
  return ctx;
}
