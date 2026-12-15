'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * GET with stale-while-revalidate for the member's travel pages: a revisit in
 * the same tab shows the last copy at once, and the same single request
 * refreshes it quietly. The copy is kept in memory only (never written to
 * storage) and keyed by the signed-in member, so one account never sees
 * another's bookings.
 */
const memory = new Map<string, unknown>();

export function useStaleGet<T>(path: string | null) {
  const { user } = useSession();
  const key = user && path ? `${user.id}:${path}` : null;
  const [data, setData] = useState<T | null>(() => (key ? ((memory.get(key) as T | undefined) ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const next = await api.get<T>(path);
      if (keyRef.current) memory.set(keyRef.current, next);
      setData(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load.');
    }
  }, [path]);

  // Show the cached copy as soon as the member is known.
  useEffect(() => {
    if (key && memory.has(key)) setData(memory.get(key) as T);
  }, [key]);
  useEffect(() => {
    void reload();
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps -- one request per page, as before

  return { data, error, reload, setData };
}
