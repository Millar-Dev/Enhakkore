import type { TFunction } from 'i18next';
import type { PublicSite, TripDeparture, TripListing } from '@enhakkore/api-client';
import { DEFAULT_SETTINGS, TRIP_STAGE_LABELS, fillMessage, formatMoney, whatsappLink } from '@enhakkore/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/core/api';

/**
 * Travel data: the same endpoints as the website's Travel pages
 * (GET /public/trips, /public/trips/:slug, /public/site), so the app and the
 * website always show the same trips, prices and seats. Applying for a place
 * and paying stay on the website page for now (opened in the in-app browser).
 */

export type TravelTab = 'upcoming' | 'completed';
export const TRAVEL_TABS: readonly TravelTab[] = ['upcoming', 'completed'];

const tripsOptions = (tab: TravelTab) => ({
  queryKey: ['travel', 'trips', tab],
  queryFn: () => api.travel.trips(tab === 'completed' ? 'past' : 'upcoming'),
  // Fresh for 2 minutes (seats change); the last list shows at once while it reloads.
  staleTime: 2 * 60_000,
});

/** Loads the upcoming trips quietly soon after the app opens, so the Travel tab opens on a list, not a spinner. */
export function usePrefetchTrips() {
  const client = useQueryClient();
  useEffect(() => {
    const handle = setTimeout(() => void client.prefetchQuery(tripsOptions('upcoming')), 2500);
    return () => clearTimeout(handle);
  }, [client]);
}

export function useTrips(tab: TravelTab) {
  return useQuery(tripsOptions(tab));
}

export function useTrip(slug: string) {
  return useQuery({ queryKey: ['travel', 'trip', slug], queryFn: () => api.travel.trip(slug), staleTime: 2 * 60_000 });
}

export function useSite() {
  return useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 10 * 60_000 });
}

/** "12 – 15 March 2027", or one date when the trip starts and ends the same day (UTC, as the website). */
export function tripDates(start: string, end: string, locale = 'en-GB'): string {
  const s = new Date(start);
  const e = new Date(end);
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', timeZone: 'UTC' };
  if (s.toISOString().slice(0, 10) === e.toISOString().slice(0, 10)) return s.toLocaleDateString(locale, { ...opts, year: 'numeric' });
  return `${s.toLocaleDateString(locale, opts)} – ${e.toLocaleDateString(locale, { ...opts, year: 'numeric' })}`;
}

/** The dates a card shows: the next departure, or the last one for a completed trip. */
export function cardDates(trip: TripListing, locale?: string): string | null {
  const d = trip.nextDeparture ?? trip.departures[trip.departures.length - 1];
  return d ? tripDates(d.startDate, d.endDate, locale) : null;
}

/** The per-person price a card or trip page leads with (next departure first, as the website). */
export function leadPrice(trip: { basePrice: number; currency: string }, next?: { price: number } | null): string {
  return formatMoney({ amount: next?.price ?? trip.basePrice, currency: trip.currency });
}

export const money = (amount: number, currency: string) => formatMoney({ amount, currency });

export const stageLabel = (stage?: string) => (stage ? TRIP_STAGE_LABELS[stage] ?? stage : null);

export const upcomingDepartures = (departures: TripDeparture[]) => departures.filter((d) => !d.past);

/** The description without the summary it often opens with (the website shows only what it adds). */
export function extraDescription(summary: string, description: string): string {
  return description.startsWith(summary) ? description.slice(summary.length).trim() : description;
}

/**
 * The WhatsApp link for a trip, using the number the team routes trip
 * enquiries to (Settings → Contacts → routing) and the trip message template.
 * Null when the site has no WhatsApp number.
 */
export function tripWhatsApp(site: PublicSite | undefined, title: string | null, context: 'trip' | 'privateTrip' | 'general' | 'donation' | 'event' = 'trip'): string | null {
  const settings = site?.settings;
  const numbers = (settings?.contact.numbers ?? []).filter((n) => n.whatsapp);
  if (!numbers.length) return null;
  const route = context === 'trip' ? settings?.contact.routing?.TRIP ?? 'all' : 'all';
  const routed = /^\d+$/.test(route) ? numbers[Number(route) - 1] : undefined;
  const number = routed ?? numbers[0]!;
  const template = settings?.whatsapp[context] ?? settings?.whatsapp.general ?? DEFAULT_SETTINGS.whatsapp[context];
  return whatsappLink(number.digits, fillMessage(template, title));
}

/** "3 days / 2 nights", or "1 day" when there is no night, as the website writes it. */
export function tripLength(tr: TFunction, days: number, nights: number): string {
  const d = tr('travel.days', { count: days });
  return nights ? `${d} / ${tr('travel.nights', { count: nights })}` : d;
}
