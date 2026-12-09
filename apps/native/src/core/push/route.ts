import { WEBSITE_URL } from '../config/env';

/**
 * Where a tapped notification leads. The server sends `link` (a website path
 * such as "/account/messages/abc") plus structured fields (A4). Only website
 * paths and Enhakkore addresses are followed; anything else opens the
 * notification centre, so a push can never send the member somewhere unknown.
 */
export function pushTarget(data: Record<string, unknown> | null | undefined): string {
  const link = typeof data?.link === 'string' ? data.link.trim() : '';
  if (link.startsWith('/') && !link.startsWith('//')) return `${WEBSITE_URL}${link}`;
  if (/^https:\/\/(www\.)?theenhakkore\.com(\/|$)/i.test(link)) return link;
  return `${WEBSITE_URL}/account/notifications`;
}

/** The in-app notification this push belongs to, if the server said. */
export function pushNotificationId(data: Record<string, unknown> | null | undefined): string | null {
  const id = data?.notificationId;
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id : null;
}

/** Android channel the server uses for every app push (services/fcm.ts). */
export const ANDROID_CHANNEL = 'enhakkore';
