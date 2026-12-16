import Link from 'next/link';
import { SmartImage } from '@/components/ds/SmartImage';
import { categoryFor } from '@/components/ds/imageUtils';
import type { ReactNode } from 'react';

/**
 * Explore in the look of the reference (Airbnb): white, photo-first cards with
 * rounded corners, a pink heart, quiet type. Enhakkore's own categories and
 * subcategories stay exactly as they are.
 */

export interface BnbPlace {
  id: string;
  slug: string;
  name?: string;
  title?: string;
  coverImage?: string | null;
  category?: { name: string; slug: string; section?: string | null; group?: string | null } | null;
  city?: { name: string } | null;
  country?: { name: string } | null;
  area?: string | null;
  infoSource?: string;
  priceRange?: string | null;
  hiddenGem?: boolean;
  memberRating?: { rating: number; count: number } | null;
  photoSource?: 'OWN' | 'GOOGLE' | null;
  isDemo?: boolean;
}

/** "Hotels" → "Hotel", "Parks & gardens" → "Park", for "Hotel in Arusha". */
const SINGULAR: Record<string, string> = {
  Hotels: 'Hotel', 'Airbnb stays': 'Airbnb stay', Apartments: 'Apartment', Lodges: 'Lodge', Resorts: 'Resort', Villas: 'Villa', 'Holiday homes': 'Holiday home', Guesthouses: 'Guesthouse', Hostels: 'Hostel', 'Other accommodation': 'Stay',
  Restaurants: 'Restaurant', Cafes: 'Café', Cafés: 'Café', 'Bars & lounges': 'Bar & lounge', Lounges: 'Lounge', 'Food outlets': 'Food spot', Catering: 'Caterer',
  'Wedding venues': 'Wedding venue', 'Conference halls': 'Conference hall', 'Party venues': 'Party venue', Gardens: 'Garden venue', Rooftops: 'Rooftop', 'Private event spaces': 'Event space',
  'National parks': 'National park', 'Parks & gardens': 'Park', Beaches: 'Beach', 'Museums & heritage': 'Museum', Viewpoints: 'Viewpoint', 'Zoos & wildlife': 'Wildlife park', 'Tourist attractions': 'Attraction', Entertainment: 'Entertainment', 'Recreation centres': 'Recreation centre', Nature: 'Nature spot', 'Places worth visiting': 'Place to visit',
};
export const kindOf = (p: BnbPlace) => SINGULAR[p.category?.name ?? ''] ?? p.category?.name ?? 'Place';

export function BnbCard({ place, heart, big = false, width }: { place: BnbPlace; heart?: ReactNode; big?: boolean; width?: string }) {
  const where = place.city?.name ?? place.area ?? place.country?.name ?? '';
  const badge = place.isDemo ? 'Demo' : place.infoSource === 'VERIFIED' ? 'Verified' : place.hiddenGem ? 'Hidden gem' : null;
  return (
    <Link href={`/experiences/places/${place.slug}`} prefetch={false} className="group block" style={width ? { width } : undefined}>
      <div className={`relative overflow-hidden rounded-2xl bg-ds-surface-sunken ${big ? 'aspect-[20/19]' : 'aspect-square'}`}>
        <SmartImage src={place.coverImage} alt="" category={categoryFor(place.category?.section ?? place.category?.name)} fallbackLabel={kindOf(place)} sizes={big ? '(max-width: 640px) 90vw, 40vw' : '(max-width: 640px) 44vw, (max-width: 1024px) 30vw, 240px'} className="transition duration-300 group-hover:scale-[1.03]" />
        {badge && <span className={`absolute left-3 top-3 rounded-full px-3 py-1 text-[0.75rem] font-semibold shadow-sm ${place.isDemo ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-raised/95 text-ds-ink'}`}>{badge}</span>}
        {heart && <span className="absolute right-1.5 top-1.5">{heart}</span>}
      </div>
      <div className="mt-2.5 space-y-0.5 text-[0.9375rem] leading-snug">
        <p className="truncate font-semibold text-ds-ink">{kindOf(place)}{where ? ` in ${where}` : ''}</p>
        <p className="truncate text-ds-ink-muted">{place.name ?? place.title}</p>
        <p className="flex items-center gap-1 text-ds-ink-muted">
          {place.priceRange ? <span className="text-ds-ink">{place.priceRange}</span> : null}
          {place.priceRange && place.memberRating ? <span aria-hidden>·</span> : null}
          {place.memberRating ? <span className="text-ds-ink">★ {place.memberRating.rating.toFixed(2)}</span> : !place.priceRange ? <span>{place.isDemo ? 'Example listing' : place.infoSource === 'VERIFIED' ? 'Verified by Enhakkore' : 'New on Enhakkore'}</span> : null}
        </p>
      </div>
    </Link>
  );
}

/** A titled row that scrolls sideways, like "Places to stay in Arusha". */
export function BnbRow({ title, href, children }: { title: string; href?: string; children: ReactNode }) {
  return (
    <section className="mt-9 first:mt-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        {href ? <Link href={href} className="inline-flex min-h-11 items-center text-[1.25rem] font-semibold tracking-tight text-ds-ink md:text-[1.4rem]">{title}</Link> : <h2 className="text-[1.25rem] font-semibold tracking-tight text-ds-ink md:text-[1.4rem]">{title}</h2>}
        {href && (
          <Link href={href} aria-label={`See all: ${title}`} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ds-surface-sunken text-ds-ink hover:bg-ds-line">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M12 5l7 7-7 7" /></svg>
          </Link>
        )}
      </div>
      <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0">{children}</ul>
    </section>
  );
}

export const ROW_ITEM = 'w-[44vw] max-w-[15rem] shrink-0 snap-start lg:w-auto lg:max-w-none';

const ICONS: Record<string, ReactNode> = {
  ALL: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-6.7 6h13.4M5.3 15h13.4M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z" />,
  STAYS: <path d="M3 18V7m0 5h18v6M3 15h18M7 12V9.5h5V12" />,
  FOOD: <path d="M4 3v7a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V3M7 3v18M20 15V3a4 4 0 0 0-4 4v6a2 2 0 0 0 2 2h2v6" />,
  VENUES: <path d="M3 21h18M5 21V10l7-6 7 6v11M9 21v-6h6v6" />,
  ATTRACTIONS: <path d="m3 20 6.5-11 4 6 2.5-3.5L21 20ZM15.5 6.5a2 2 0 1 0 0-.01" />,
};

export function BnbIcon({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name] ?? ICONS.ALL}
    </svg>
  );
}

/** A town tile for "Destinations for you": its picture and how many places are listed. */
export function DestinationCard({ name, href, image, count }: { name: string; href: string; image: string | null; count: number }) {
  return (
    <Link href={href} prefetch={false} className="group block">
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-ds-surface-sunken">
        <SmartImage src={image} alt="" category="travel" sizes="(max-width: 640px) 44vw, 240px" className="transition duration-300 group-hover:scale-[1.03]" />
        <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" aria-hidden />
        <span className="absolute inset-x-3 bottom-3 text-white">
          <span className="block truncate text-[1.05rem] font-semibold leading-tight">{name}</span>
          <span className="block text-[0.8125rem] text-white/85">{count} place{count === 1 ? '' : 's'}</span>
        </span>
      </div>
    </Link>
  );
}
