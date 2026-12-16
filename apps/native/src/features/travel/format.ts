import type { TripListing } from '@enhakkore/api-client';
import type { TFunction } from 'i18next';
import type { PillStatus } from '@/ui';
import { tripDates, tripLength } from './data';

/**
 * Display helpers for the Travel cards. They only reshape what the trip already
 * says (its dates, length, places and stage); nothing is estimated or filled in.
 */

/** A space that never breaks a line. */
export const NBSP = '\u00A0';

/** The same words, kept on one line ("3 days / 2 nights" never wraps as "3 / days"). */
export const keepTogether = (text: string) => text.replace(/ /g, NBSP);

/** The day of the month, as this locale writes it on its own ("20"). */
function dayOf(date: Date, locale: string): string {
  return date.toLocaleDateString(locale, { day: 'numeric', timeZone: 'UTC' });
}

function longDate(date: Date, locale: string, year: boolean): string {
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

/**
 * The dates of a departure, as short as they read clearly, each date kept on one line:
 * "18 – 20 December 2026" within a month (for locales that write the day first),
 * "27 February – 1 March 2027" across months, "28 December 2026 – 2 January 2027"
 * across years, and one date for a day trip. UTC, as the website.
 */
export function rangeLabel(start: string, end: string, locale = 'en-GB'): string {
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  const sameDay = s.toISOString().slice(0, 10) === e.toISOString().slice(0, 10);
  if (sameDay) return keepTogether(longDate(s, locale, true));
  // A line may break after the dash, never inside a date.
  const join = (a: string, b: string) => `${keepTogether(a)}${NBSP}– ${keepTogether(b)}`;
  if (s.getUTCFullYear() !== e.getUTCFullYear()) return join(longDate(s, locale, true), longDate(e, locale, true));
  if (s.getUTCMonth() === e.getUTCMonth()) {
    const endFull = longDate(e, locale, true);
    // "20 December 2026" starts with its day: "18 – 20 December 2026" reads right. Otherwise keep both dates whole.
    if (endFull.startsWith(`${dayOf(e, locale)} `)) return `${dayOf(s, locale)}${NBSP}–${NBSP}${keepTogether(endFull)}`;
  }
  const [a, b] = tripDates(start, end, locale).split(' – ');
  return b === undefined ? keepTogether(a ?? '') : join(a ?? '', b);
}

/** The departure a card is about: the next one, or the last one for a trip that has taken place. */
export function departureOf(trip: TripListing): { startDate: string; endDate: string } | null {
  return trip.nextDeparture ?? trip.departures[trip.departures.length - 1] ?? null;
}

/** The card's dates, or null when the trip has no departure yet. */
export function cardRange(trip: TripListing, locale?: string): string | null {
  const d = departureOf(trip);
  if (!d) return null;
  return rangeLabel(d.startDate, d.endDate, locale) || null;
}

/** "3 days / 2 nights" on one line, or null when the trip does not say how long it is. */
export function lengthLabel(tr: TFunction, trip: Pick<TripListing, 'durationDays' | 'durationNights'>): string | null {
  if (!trip.durationDays || trip.durationDays < 1) return null;
  return keepTogether(tripLength(tr, trip.durationDays, Math.max(0, trip.durationNights || 0)));
}

/** Places on the next departure, from its own capacity and bookings. */
export type Availability = { kind: 'left'; count: number } | { kind: 'full' } | { kind: 'closed' };

/**
 * What the card says about places: how many are left while applications are
 * open, "Full" when none are, "Applications closed" otherwise. Null without
 * an upcoming departure (nothing to say).
 */
export function availabilityOf(next: TripListing['nextDeparture']): Availability | null {
  if (!next || typeof next.seatsLeft !== 'number') return null;
  if (next.seatsLeft <= 0) return { kind: 'full' };
  if (!next.bookable) return { kind: 'closed' };
  return { kind: 'left', count: next.seatsLeft };
}

/** The status colour for each trip stage the API sends; anything else shows no pill. */
export const STAGE_STATUS: Readonly<Record<string, PillStatus>> = {
  REGISTRATION_OPEN: 'open',
  MINIMUM_NOT_REACHED: 'pending',
  MINIMUM_REACHED: 'open',
  SUPPLIER_CONFIRMATION: 'pending',
  TRIP_CONFIRMED: 'confirmed',
  DEPARTURE_READY: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
};

/** The pill for a trip's stage (its colour and the key of its words), or null for a stage the app does not know. */
export function stagePill(stage: string | undefined | null): { status: PillStatus; key: string } | null {
  if (!stage) return null;
  const status = STAGE_STATUS[stage];
  return status ? { status, key: `travel.stage.${stage}` } : null;
}

/** The trip types the API sends, each with its own words (travel.type.*). */
export const TRIP_TYPE_KEYS = ['GROUP', 'PRIVATE', 'SAFARI', 'BEACH', 'ADVENTURE', 'CULTURAL', 'INTERNATIONAL'] as const;

/** The translation key for a trip's type, or null when the type is missing or unknown. */
export function typeKey(type: string | undefined | null): string | null {
  return type && (TRIP_TYPE_KEYS as readonly string[]).includes(type) ? `travel.type.${type}` : null;
}

/**
 * The serif title face's full height for one line, in ems (DM Serif Display: ascent 1036 +
 * descent 335 per 1000 units). Tighter lines than this let its tallest letters stick out of
 * the line, where a clipped title box would cut them.
 */
const SERIF_LINE = 1.371;

/**
 * Title sizes for the serif name on a cover: long names step down so they stay within four
 * lines. The small padding above and below gives the letters that stick out of a tight line
 * room inside the title's own box (Android draws them there; a clamped box keeps them).
 */
export function titleSize(title: string, base: { size: number; lineHeight: number }): { fontSize: number; lineHeight: number; paddingVertical: number } {
  const length = title.length;
  const step = length <= 26 ? 2 : length <= 48 ? 6 : 8;
  const fontSize = base.size - step;
  const lineHeight = base.lineHeight - step;
  return { fontSize, lineHeight, paddingVertical: Math.max(0, Math.ceil((fontSize * SERIF_LINE - lineHeight) / 2)) };
}
