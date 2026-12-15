import { DEFAULT_TIMEZONE, formatWhen, resolveTimeZone, type WhenStyle } from '@enhakkore/shared';

/**
 * A venue time as plain text, in the venue's zone with its label
 * ("Sat 19 Dec, 19:00 GMT+3"). Deterministic on server and browser, so safe in
 * server components; in JSX prefer <When> (components/ui/When), which also adds
 * the member's own time after mount.
 */
export function venueText(at: string | Date | null | undefined, venueTz: string | null | undefined, style: WhenStyle = 'datetime'): string {
  if (!at) return '';
  const d = typeof at === 'string' ? new Date(at) : at;
  if (Number.isNaN(d.getTime())) return '';
  return formatWhen(d, { venueTz: resolveTimeZone(venueTz, DEFAULT_TIMEZONE), style });
}
