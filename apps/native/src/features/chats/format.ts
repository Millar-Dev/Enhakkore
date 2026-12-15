import { zonedDate } from '@enhakkore/shared';
import { memberTimeZone } from '@/core/timeZone';

/** Two letters for a picture-less person or group. */
export function initialsOf(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : (parts[0]?.[1] ?? ''))).toUpperCase() || '?';
}

/** "14:05" today, "Mon" this week, "3 Dec" before that, in the member's zone (account setting → phone). */
export function inboxTime(iso: string | null, locale = 'en-GB', now = new Date(), zone: string = memberTimeZone()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    if (zonedDate(date, zone) === zonedDate(now, zone)) return formatTime(date, zone, locale);
    if (now.getTime() - date.getTime() < 6 * 86_400_000) return date.toLocaleDateString(locale, { weekday: 'short', timeZone: zone });
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: zone });
  } catch {
    return date.toLocaleDateString();
  }
}

/** Time under a bubble, in the member's zone. */
export function bubbleTime(iso: string, locale = 'en-GB', zone: string = memberTimeZone()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return formatTime(date, zone, locale);
  } catch {
    return '';
  }
}

function formatTime(date: Date, zone: string, locale: string): string {
  return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: zone });
}
