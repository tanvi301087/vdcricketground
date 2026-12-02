import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { toApiError, type ApiError } from '../utils/errors';

export interface ApiQuery<T> {
  /** Latest loaded data (kept while a reload is in progress, so the page doesn't flash empty). */
  data: T | null;
  loading: boolean;
  error: ApiError | null;
  /** Loads the data again (e.g. after a delete). */
  reload: () => void;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: ApiError | null;
}

/**
 * Loads data for a page and reloads it when `deps` change (typically the URL's query string).
 * Responses from older requests are ignored, so fast filter changes never show stale data.
 */
export function useApiQuery<T>(load: () => Promise<T>, deps: unknown[]): ApiQuery<T> {
  const [version, setVersion] = useState(0);
  const [settled, setSettled] = useState<Settled<T>>({ key: '', data: null, error: null });
  const requestKey = JSON.stringify(deps) + '#' + version;

  // Always calls the latest `load` without making it an effect dependency.
  const runLoad = useEffectEvent(load);

  useEffect(() => {
    let current = true;
    runLoad().then(
      (data) => current && setSettled({ key: requestKey, data, error: null }),
      (e: unknown) => current && setSettled((prev) => ({ key: requestKey, data: prev.data, error: toApiError(e) })),
    );
    return () => {
      current = false;
    };
  }, [requestKey]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const loading = settled.key !== requestKey;
  return { data: settled.data, loading, error: loading ? null : settled.error, reload };
}
