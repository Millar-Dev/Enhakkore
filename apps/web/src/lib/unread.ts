'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The unread notification count, shared by every bar that shows the bell
 * (the site header and Explore's action bar). One request per page change,
 * however many bars are mounted; each bar gets the same number.
 */
const store = { n: 0, page: '', at: 0, subs: new Set<(n: number) => void>() };

export function useUnreadNotifications(): number {
  const { status } = useSession();
  const pathname = usePathname();
  const [n, setN] = useState(store.n);
  useEffect(() => {
    store.subs.add(setN);
    return () => { store.subs.delete(setN); };
  }, []);
  useEffect(() => {
    if (status !== 'authenticated') { setN(0); return; }
    // Another bar already asked for this page a moment ago: share its answer.
    if (store.page === pathname && Date.now() - store.at < 3000) { setN(store.n); return; }
    store.page = pathname;
    store.at = Date.now();
    api
      .get<{ items: { read: boolean }[]; unread?: number }>('/me/notifications')
      .then((data) => {
        store.n = data.unread ?? data.items.filter((item) => !item.read).length;
        store.subs.forEach((f) => f(store.n));
      })
      .catch(() => undefined);
  }, [status, pathname]);
  return n;
}
