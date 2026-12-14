import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useUnreadCounts } from '@/features/account/data';
import { api } from '../api';
import { openLink } from '../links';
import { pushSupported, sendToken, syncPush } from '.';
import { pushNotificationId, pushTarget } from './route';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/**
 * Mounted while signed in: keeps the token current, opens the right screen
 * when a notification is tapped (also when the tap started the app), marks it
 * read, and refreshes the notification lists when one arrives.
 */
export function PushBridge() {
  const router = useRouter();
  const qc = useQueryClient();
  const handled = useRef(new Set<string>());
  const unread = useUnreadCounts().data?.unread;

  // The app icon's number follows the real unread count.
  useEffect(() => {
    if (pushSupported && typeof unread === 'number') void Notifications.setBadgeCountAsync(unread).catch(() => undefined);
  }, [unread]);

  useEffect(() => {
    if (!pushSupported) return undefined;
    void syncPush();
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const key = response.notification.request.identifier;
      if (handled.current.has(key)) return;
      handled.current.add(key);
      const data = response.notification.request.content.data as Record<string, unknown>;
      const id = pushNotificationId(data);
      if (id) void api.me.markRead([id]).catch(() => undefined);
      void openLink(pushTarget(data), router, '/account/notifications');
      void qc.invalidateQueries({ queryKey: ['me', 'notifications'] });
    };
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
    const tap = Notifications.addNotificationResponseReceivedListener(open);
    const arrive = Notifications.addNotificationReceivedListener(() => {
      void qc.invalidateQueries({ queryKey: ['me', 'notifications'] });
      void qc.invalidateQueries({ queryKey: ['chats'] });
    });
    // The new token comes with the event; asking the phone again would announce it again (a loop on Android).
    const token = Notifications.addPushTokenListener((event) => {
      if (typeof event.data === 'string') void sendToken(event.data).catch(() => undefined);
    });
    return () => {
      tap.remove();
      arrive.remove();
      token.remove();
    };
  }, [router, qc]);

  return null;
}
