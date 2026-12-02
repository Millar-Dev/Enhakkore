'use client';

import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The phone vibrates when something new arrives in Messages: a new personal
 * message, a message request or a friend request. Checked every 20 seconds
 * while the site is open and when it comes back to the screen. (Browsers
 * only allow vibration on a visible page after the member has tapped
 * something; iPhones do not support it. With the site closed, push
 * notifications vibrate instead.)
 */
export function MessageBuzz() {
  const { status } = useSession();
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (status !== 'authenticated') { last.current = null; return; }
    let live = true;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      api.get<{ unread: number; requests: number; friendRequests?: number }>('/messages/summary').then((r) => {
        if (!live) return;
        const total = r.unread + r.requests + (r.friendRequests ?? 0);
        if (last.current !== null && total > last.current && 'vibrate' in navigator) {
          try { navigator.vibrate([200, 100, 200]); } catch { /* not allowed yet */ }
        }
        last.current = total;
        window.dispatchEvent(new CustomEvent('enh:chats-summary', { detail: total }));
      }).catch(() => undefined);
    };
    check();
    const timer = setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [status]);
  return null;
}
