import { shortenText, wellFormedText } from '@enhakkore/shared';
/**
 * Structured routing data (A4), sent next to `link`. The phone app opens the
 * right screen from `type` and `id` instead of parsing the link; older apps and
 * the website keep using `link`. All values are strings (Firebase requires it).
 */
export interface PushData {
  /** What happened, e.g. "CHAT_MESSAGE", "FRIEND_REQUEST" (the notification type). */
  type?: string;
  /** The thing it is about (chat, activity, request…), when known. */
  id?: string;
  /** The in-app notification this push belongs to, so the app can mark it read. */
  notificationId?: string;
}

export interface PushPayload {
  title: string;
  body: string;
  link?: string | null;
  tag?: string;
  icon?: string | null;
  data?: PushData;
}

/** Flat string map for the push services: link plus the structured fields that are set. */
export function pushDataFields(payload: Pick<PushPayload, 'link' | 'tag' | 'data'>): Record<string, string> {
  const fields: Record<string, string> = { link: payload.link ?? '/account/notifications' };
  if (payload.tag) fields.tag = payload.tag;
  for (const [key, value] of Object.entries(payload.data ?? {})) {
    if (typeof value === 'string' && value) fields[key] = shortenText(wellFormedText(value), 200);
  }
  return fields;
}
