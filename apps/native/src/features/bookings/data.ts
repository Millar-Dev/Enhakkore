import type { BookingRequestRow, MemberPass, MyTripRow, ReservationRow } from '@enhakkore/api-client';
import { formatMoney, moneyBackLines, type MoneyBack } from '@enhakkore/shared';

/**
 * My bookings: trips, reservations, requests and passes, from the same
 * Account Centre lists the website reads. Nothing is worked out here that the
 * server has not already decided; this only sorts rows into tabs and picks
 * the words and colours for each state.
 */

export const TRIP_TABS = ['upcoming', 'completed', 'cancelled'] as const;
export type TripTab = (typeof TRIP_TABS)[number];
export const RESERVATION_TABS = ['active', 'history'] as const;
export type ReservationTab = (typeof RESERVATION_TABS)[number];
export const REQUEST_TABS = ['pending', 'processed'] as const;
export type RequestTab = (typeof REQUEST_TABS)[number];
export const PASS_TABS = ['active', 'history'] as const;
export type PassTab = (typeof PASS_TABS)[number];

export type Tone = 'success' | 'danger' | 'muted' | 'default';

export function tripsFor(rows: MyTripRow[], tab: TripTab): MyTripRow[] {
  const phase = tab === 'upcoming' ? 'UPCOMING' : tab === 'completed' ? 'COMPLETED' : 'CANCELLED';
  const list = rows.filter((r) => r.phase === phase);
  // Upcoming soonest first; the rest most recent first.
  return tab === 'upcoming' ? list : [...list].sort((a, b) => +new Date(b.startDate) - +new Date(a.startDate));
}

/** Waiting and confirmed reservations are current; the rest are history. */
export function reservationsFor(rows: ReservationRow[], tab: ReservationTab): ReservationRow[] {
  const active = (r: ReservationRow) => r.state === 'PENDING' || r.state === 'CONFIRMED';
  return rows.filter((r) => (tab === 'active' ? active(r) : !active(r)));
}

export function requestsFor(rows: BookingRequestRow[], tab: RequestTab): BookingRequestRow[] {
  return rows.filter((r) => (tab === 'pending' ? r.state === 'PENDING' : r.state !== 'PENDING'));
}

export function passesFor(rows: MemberPass[], tab: PassTab): MemberPass[] {
  const active = (p: MemberPass) => p.status === 'VALID' || p.status === 'CHECKED_IN';
  return rows.filter((p) => (tab === 'active' ? active(p) : !active(p)));
}

/** Colour for a state, whichever list it comes from. */
export function toneFor(state: string): Tone {
  if (['CONFIRMED', 'ACCEPTED', 'VALID', 'CHECKED_IN', 'UPCOMING'].includes(state)) return 'success';
  if (['DECLINED', 'CANCELLED', 'REFUNDED'].includes(state)) return 'danger';
  if (['COMPLETED', 'CLOSED', 'EXPIRED'].includes(state)) return 'muted';
  return 'default';
}

/** "12 – 15 March 2027", "12 March 2027" or null. */
export function dateRange(start: string | null | undefined, end: string | null | undefined, locale: string): string | null {
  if (!start) return null;
  const a = new Date(start);
  if (Number.isNaN(+a)) return null;
  const long: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
  const b = end ? new Date(end) : null;
  if (!b || Number.isNaN(+b) || a.toDateString() === b.toDateString()) return a.toLocaleDateString(locale, long);
  const sameYear = a.getFullYear() === b.getFullYear();
  const first = a.toLocaleDateString(locale, sameYear ? { day: 'numeric', month: 'long' } : long);
  return `${first} – ${b.toLocaleDateString(locale, long)}`;
}

/** Only waiting for the second person's check: said in the approved words. */
export function onlyBeingChecked(row: { refundPending?: boolean; moneyBack?: MoneyBack | null }): boolean {
  return !!row.refundPending && (!row.moneyBack || (row.moneyBack.owed === 0 && row.moneyBack.returned === 0));
}

/** What the traveller is told about money coming back to them, in their language. Empty when none ever was. */
export function moneyBackText(back: MoneyBack | null | undefined, language: string): string[] {
  return back ? moneyBackLines(back, language.startsWith('sw') ? 'sw' : 'en') : [];
}

/** "TZS 150,000" when something is still to pay, otherwise null. */
export function outstanding(row: Pick<MyTripRow, 'outstanding' | 'currency' | 'status'>): string | null {
  if (row.outstanding <= 0 || ['CANCELLED', 'REFUNDED'].includes(row.status)) return null;
  return formatMoney({ amount: row.outstanding, currency: row.currency });
}

/** When a pass is for, in the member's language. */
export function passWhen(startsAt: string | null, locale: string): string | null {
  if (!startsAt) return null;
  const d = new Date(startsAt);
  if (Number.isNaN(+d)) return null;
  return d.toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
