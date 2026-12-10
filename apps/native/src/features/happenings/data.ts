import type { ActivityDetail, ActivityListing, EventDetail } from '@enhakkore/api-client';
import { formatMoney, type Money } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * Activities and events: the same endpoints as the website's pages
 * (GET /public/activities/:slug and /public/events/:slug). Joining an
 * activity happens in the app; event registration and tickets stay on the
 * website (or the organiser's own page).
 */

export const activityKey = (slug: string) => ['activity', slug] as const;

export function useActivity(slug: string) {
  return useQuery({ queryKey: activityKey(slug), queryFn: () => api.activities.get(slug) });
}

export function useEvent(slug: string) {
  return useQuery({ queryKey: ['event', slug], queryFn: () => api.events.get(slug) });
}

const ZONE = 'Africa/Dar_es_Salaam';

/** A date or time in the place's own time zone, as the website shows it. */
export function inZone(iso: string, zone: string | undefined, opts: Intl.DateTimeFormatOptions, locale = 'en-GB'): string {
  try {
    return new Date(iso).toLocaleString(locale, { ...opts, timeZone: zone || ZONE });
  } catch {
    return new Date(iso).toLocaleString(locale, opts);
  }
}

export function placeLabel(item: { city?: { name: string } | null; country?: { name: string } | null }): string {
  return [item.city?.name, item.country?.name].filter(Boolean).join(', ');
}

/** "Free", a formatted price, or null when there is none. */
export function priceLabel(amount: number | null | undefined, currency: string | null | undefined, free = 'Free'): string | null {
  if (amount === null || amount === undefined || !currency) return null;
  if (amount === 0) return free;
  return formatMoney({ amount, currency } as Money);
}

/** Has the activity happened (one-off and past its end), as the website decides. */
export function activityEnded(a: ActivityListing, now = Date.now()): boolean {
  if (a.status === 'COMPLETED') return true;
  if (!a.startsAt || a.recurrence) return false;
  return new Date(a.endsAt ?? a.startsAt).getTime() < now;
}

export function activityOpen(a: ActivityListing, now = Date.now()): boolean {
  return !activityEnded(a, now) && ['PUBLISHED', 'FULL'].includes(a.status);
}

export type JoinState = 'organiser' | 'closed' | 'going' | 'requested' | 'waitlist' | 'join' | 'waitlistJoin' | 'request';

/** Which button the bottom bar shows, in the website's order. */
export function joinState(d: ActivityDetail, now = Date.now()): JoinState {
  const a = d.activity;
  if (d.viewer?.isOrganiser) return 'organiser';
  if (!activityOpen(a, now)) return 'closed';
  const s = d.viewer?.requestStatus;
  if (s === 'APPROVED') return 'going';
  if (s === 'REQUESTED') return 'requested';
  if (s === 'WAITLIST') return 'waitlist';
  const full = !!a.capacity && d.approvedCount >= a.capacity;
  if (full) return 'waitlistJoin';
  return a.joinMode === 'APPROVAL' ? 'request' : 'join';
}

export function eventEnded(e: EventDetail, now = Date.now()): boolean {
  return e.status === 'COMPLETED' || new Date(e.endsAt ?? e.startsAt).getTime() < now;
}

/** Where tickets come from: the website's form, the organiser's page, or nowhere. */
export function eventRegistration(e: EventDetail, now = Date.now()): 'closed' | 'website' | 'external' | 'none' {
  if (eventEnded(e, now) || e.status === 'CANCELLED') return 'closed';
  if (e.registrationMode === 'ENHAKKORE' && e.status === 'PUBLISHED') return 'website';
  if (e.registrationMode === 'EXTERNAL' && e.externalUrl) return 'external';
  return 'none';
}

export function mapsUrl(where: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}`;
}
