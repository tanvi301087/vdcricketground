import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Reads query-string values case-insensitively, so links in the old MVC format
 * (e.g. /reports?Type=daily&FromDate=2026-12-01) keep working.
 */
export function useQueryParams() {
  const [params, setParams] = useSearchParams();

  const get = useCallback(
    (name: string): string | null => {
      const lower = name.toLowerCase();
      for (const [key, value] of params.entries()) {
        if (key.toLowerCase() === lower) return value || null;
      }
      return null;
    },
    [params],
  );

  const getInt = useCallback(
    (name: string): number | null => {
      const v = get(name);
      if (v === null) return null;
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) ? n : null;
    },
    [get],
  );

  return { params, setParams, get, getInt, key: params.toString() };
}

/** Builds a query string from values, skipping empty ones: { search: 'a', page: 2 } → "?search=a&page=2". */
export function buildQuery(values: Record<string, string | number | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) {
    if (v !== null && v !== undefined && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}
