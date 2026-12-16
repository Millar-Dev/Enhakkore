/** Two letters for a picture-less person or group. */
export function initialsOf(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : (parts[0]?.[1] ?? ''))).toUpperCase() || '?';
}

/** "14:05" today, "Mon" this week, "3 Dec" before that (East Africa Time, as the website). */
export function inboxTime(iso: string | null, locale = 'en-GB', now = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const tz = 'Africa/Dar_es_Salaam';
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: tz });
  try {
    if (day(date) === day(now)) return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: tz });
    if (now.getTime() - date.getTime() < 6 * 86_400_000) return date.toLocaleDateString(locale, { weekday: 'short', timeZone: tz });
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: tz });
  } catch {
    return date.toLocaleDateString();
  }
}

/** Time under a bubble. */
export function bubbleTime(iso: string, locale = 'en-GB'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
  } catch {
    return '';
  }
}

/** "Sat 20 Dec": the day an activity or event starts (East Africa Time). Empty when unknown. */
export function startDay(iso: string | null | undefined, locale = 'en-GB'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' });
  } catch {
    return date.toLocaleDateString();
  }
}
