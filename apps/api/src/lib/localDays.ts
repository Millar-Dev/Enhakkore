/**
 * Local-day helpers for request filters and place zones.
 *
 * Replaces lib/eatDay.ts (fixed UTC+3). A picked day ("2026-12-15") is a
 * calendar day in a zone; it becomes the half-open instant range
 * [dayStartIn(day, zone), nextDayStartIn(day, zone)), which is 23 or 25 hours
 * long on daylight-saving days. Member-facing filters read picked days in the
 * member's zone (memberZone); things that happen somewhere use the place zone.
 */
import { DEFAULT_TIMEZONE, dayStartIn, formatWhen, isPlainDate, nextDayStartIn, parseTimeZone, resolveTimeZone } from '@enhakkore/shared';
import { ApiError } from './http';

/** Exactly a day as YYYY-MM-DD (a date input's value), nothing before or after it. */
export const isPlainDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function badDay(field: string): never {
  throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { [field]: 'Choose a real date (YYYY-MM-DD).' });
}

/**
 * The picked day in a query value that starts with YYYY-MM-DD, or null when
 * the value is missing or not date-shaped. A date-shaped value that is not a
 * real date (2026-02-31) is a 422 field error, never rolled over.
 */
export function pickedDay(value: string | undefined | null, field: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const day = value.slice(0, 10);
  if (!isPlainDate(day)) badDay(field);
  return day;
}

/**
 * Prisma range for picked `from` / `to` days in `zone`: from the start of
 * `from` up to (not including) the start of the day after `to`.
 */
export function pickedRange(from: string | undefined | null, to: string | undefined | null, zone: string): { gte?: Date; lt?: Date } {
  const fromDay = pickedDay(from, 'from');
  const toDay = pickedDay(to, 'to');
  return {
    ...(fromDay ? { gte: dayStartIn(fromDay, zone) } : {}),
    ...(toDay ? { lt: nextDayStartIn(toDay, zone) } : {}),
  };
}

/**
 * The zone a place-bound thing happens in: its own zone → city → country →
 * Africa/Dar_es_Salaam. A country zone of "UTC" is the column default
 * (unknown), so it is skipped; an explicit "UTC" on the record or city is kept.
 */
export function placeZone(own?: string | null, city?: string | null, country?: string | null): string {
  const countryZone = parseTimeZone(country);
  return resolveTimeZone(own, city, countryZone === 'UTC' ? null : countryZone, DEFAULT_TIMEZONE);
}

/**
 * A time for notification and push texts about something that happens at a
 * place: the venue's clock with its zone label ("Sat 19 Dec, 19:00 GMT+3").
 * One text goes to many members, so it never assumes the reader's zone.
 */
export function venueWhen(at: Date, zone: string | null | undefined, style: 'datetime' | 'time' | 'weekday' | 'date' = 'datetime'): string {
  return formatWhen(at, { venueTz: resolveTimeZone(zone), style, showViewerTime: false });
}

/** A time for one member's own text (a reminder, a personal record): their zone, with its label. */
export function memberWhen(at: Date, zone: string | null | undefined, style: 'datetime' | 'time' = 'datetime'): string {
  return formatWhen(at, { viewerTz: resolveTimeZone(zone), style, showZone: true });
}

/** A date-only value (departure, birthday, deal day) as its calendar date — never shifted through a zone. */
export function plainDay(value: Date): string {
  return value.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
