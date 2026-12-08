'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { currentSubscription, pushSupported } from '@/lib/push';
import { useSession } from '@/lib/session';

const SYNC_KEY = 'enh.pushSync';

/**
 * Keeps this device's push subscription current. Browsers can replace a
 * subscription (the service worker re-subscribes on "pushsubscriptionchange"),
 * so once per visit a signed-in device re-registers the one it has. The server
 * removes endpoints that the push service reports as gone (404/410).
 */
export function PushSync() {
  const { user } = useSession();
  useEffect(() => {
    if (!user || !pushSupported() || Notification.permission !== 'granted') return;
    try { if (window.sessionStorage.getItem(SYNC_KEY) === user.id) return; } catch { /* ignore */ }
    currentSubscription()
      .then(async (subscription) => {
        if (!subscription) return;
        const json = subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
        await api.post('/me/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
        try { window.sessionStorage.setItem(SYNC_KEY, user.id); } catch { /* ignore */ }
      })
      .catch(() => undefined);
  }, [user]);
  return null;
}
