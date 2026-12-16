import type { Paged, PlaceDetail, PlaceRow, PlaceSection, ShowcasePlace } from '@enhakkore/api-client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * Experiences data: the same endpoints the website's Experiences uses
 * (GET /public/xp/showcase, /public/places, /public/places/:slug), so the app
 * and the website always show the same places. Answers are kept on the phone,
 * so the last results show at once, also offline. Nothing is filled in: a
 * label shows only when the place's own record has it.
 */

export const SECTIONS: readonly PlaceSection[] = ['FOOD', 'STAYS', 'VENUES', 'ATTRACTIONS'];
export const PAGE_SIZE = 24;

/** A place as the lists show it, from either the showcase or the places list. */
export type PlaceCard = ShowcasePlace;

export function toCard(p: PlaceRow): PlaceCard {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    summary: p.summary ?? null,
    image: p.coverImage ?? null,
    href: `/experiences/places/${p.slug}`,
    category: p.category?.name ?? null,
    where: [p.area, p.city?.name, p.country?.name].filter(Boolean).join(', '),
    sponsored: !!p.sponsored,
    submittedByBusiness: p.infoSource === 'BUSINESS_SUBMITTED',
    visitedAt: p.visitedAt ?? null,
  };
}

/** The still image YouTube publishes for a video, or null for any other address. */
export function youTubeThumb(url: string): string | null {
  const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/.exec(url);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null;
}

/** The place slug in a website path such as "/experiences/places/kilimanjaro-lodge". */
export function slugOf(href: string): string | null {
  const m = /^\/experiences\/places\/([^/?#]+)/.exec(href);
  return m ? decodeURIComponent(m[1]!) : null;
}

export interface PlaceVideo {
  url: string;
  title?: string;
  poster?: string;
  addedAt?: string;
}

const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string' && v.length > 0) : []);

/** Photos and videos of a place, in the same order the website shows them. */
export function mediaOf(data: PlaceDetail): { photos: string[]; videos: PlaceVideo[] } {
  const place = data.place;
  const photos = data.photos?.length ? data.photos : [place.coverImage, ...strings(place.gallery)].filter((p): p is string => typeof p === 'string' && p.length > 0);
  const videos: PlaceVideo[] = (Array.isArray(place.videos) ? (place.videos as PlaceVideo[]) : []).filter((v) => typeof v?.url === 'string' && v.url.length > 0);
  if (typeof place.videoUrl === 'string' && place.videoUrl && !videos.some((v) => v.url === place.videoUrl)) {
    videos.push({ url: place.videoUrl, title: place.name });
  }
  videos.sort((a, b) => String(b.addedAt ?? '').localeCompare(String(a.addedAt ?? '')));
  return { photos, videos };
}

/** Facilities and amenities together, each once. */
export function offersOf(place: PlaceDetail['place']): string[] {
  return [...new Set([...strings(place.facilities), ...strings(place.amenities)])];
}

export function hoursOf(place: PlaceDetail['place']): { days: string; hours: string }[] {
  return Array.isArray(place.openingHours) ? (place.openingHours as { days?: unknown; hours?: unknown }[]).filter((r) => typeof r?.days === 'string' && typeof r?.hours === 'string') as { days: string; hours: string }[] : [];
}

export function socialsOf(place: PlaceDetail['place']): { label: string; url: string }[] {
  return Array.isArray(place.socials) ? (place.socials as { label?: unknown; url?: unknown }[]).filter((s) => typeof s?.label === 'string' && typeof s?.url === 'string' && /^https?:\/\//i.test(s.url as string)) as { label: string; url: string }[] : [];
}

/** "Arusha, Tanzania" from the place's own area, city and country. */
export function whereOf(place: PlaceDetail['place']): string {
  const name = (x: unknown) => (x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' ? (x as { name: string }).name : null);
  return [typeof place.area === 'string' ? place.area : null, name(place.city), name(place.country)].filter(Boolean).join(', ');
}

/* ---------------------------------- queries --------------------------------- */

export function useShowcase(country: string) {
  return useQuery({ queryKey: ['xp', 'showcase', country], queryFn: () => api.experiences.showcase(country || undefined), staleTime: 60_000 });
}

export function usePlaces(filters: { country: string; section: PlaceSection | ''; q: string }) {
  return useInfiniteQuery({
    queryKey: ['xp', 'places', filters],
    queryFn: ({ pageParam }) =>
      api.experiences.places({
        ...(filters.country ? { country: filters.country } : {}),
        ...(filters.section ? { section: filters.section } : {}),
        ...(filters.q ? { q: filters.q } : {}),
        pageSize: PAGE_SIZE,
        page: pageParam,
        sort: 'recent',
      }),
    initialPageParam: 1,
    getNextPageParam: (last: Paged<PlaceRow> | null) => (last && last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    staleTime: 60_000,
  });
}

export function usePlace(slug: string) {
  return useQuery({ queryKey: ['xp', 'place', slug], queryFn: () => api.experiences.place(slug), staleTime: 60_000 });
}
