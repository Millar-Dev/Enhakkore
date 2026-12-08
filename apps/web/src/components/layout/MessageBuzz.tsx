'use client';

import { useEffect, useRef } from 'react';
import { REALTIME_URL, api, getToken } from '@/lib/api';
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
    // Realtime: the server tells this member's devices when any of their chats
    // changes, so the badge and the Chats inbox refresh at once. Polling stays as
    // the fallback for when the socket cannot connect.
    let socket: { disconnect: () => void } | null = null;
    let soon: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      if (soon) clearTimeout(soon);
      soon = setTimeout(() => { check(); window.dispatchEvent(new Event('enh:inbox-changed')); }, 400);
    };
    const token = getToken();
    if (token) {
      void import('socket.io-client').then(({ io }) => {
        if (!live) return;
        const s = io(REALTIME_URL, { path: '/realtime', auth: { token }, transports: ['websocket', 'polling'] });
        s.on('inbox:changed', changed);
        // Enhakkore Nearby: a match started or ended; the Nearby card refreshes.
        s.on('nearby:changed', () => window.dispatchEvent(new Event('enh:nearby-changed')));
        socket = s;
      }).catch(() => undefined);
    }
    const timer = setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => { live = false; clearInterval(timer); if (soon) clearTimeout(soon); socket?.disconnect(); document.removeEventListener('visibilitychange', check); };
  }, [status]);
  return null;
}
