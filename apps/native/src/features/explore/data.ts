import type { ExploreCard, ExplorePage, ExploreQuery, SaveType } from '@enhakkore/api-client';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/core/api';
import { venueWhen } from '@/core/timeZone';
import { getStore } from '@/core/storage/store';
import { useSession } from '@/core/session/SessionProvider';

/**
 * Explore data. Everything comes from the same endpoints the website uses
 * (GET /public/xp/explore, /public/countries, /community/saved…), so the app
 * and the website always show the same activities, communities and events.
 * Pages are cached on the phone: the last results show at once, also offline.
 */

/* ------------------------------ country choice ----------------------------- */

const COUNTRY_KEY = 'enh.explore.country';
export const DEFAULT_COUNTRY = 'TZ';

/** The country Explore opens on: this phone's last choice, else Tanzania. '' means every country. */
export function savedCountry(): string {
  try {
    const value = getStore().getString(COUNTRY_KEY);
    if (value === 'ALL') return '';
    if (value && /^[A-Z]{2}$/.test(value)) return value;
  } catch {
    // Storage not ready yet: fall through to the default.
  }
  return DEFAULT_COUNTRY;
}

export function rememberCountry(code: string) {
  try {
    getStore().set(COUNTRY_KEY, code || 'ALL');
  } catch {
    // Not remembered this time; the choice still applies now.
  }
}

export const flag = (code: string) =>
  /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍';

/* ---------------------------------- lists ---------------------------------- */

export type ExploreFilters = Omit<ExploreQuery, 'page'>;

/** Lists stay fresh for 5 minutes; pull down to reload sooner. */
export const LIST_STALE = 5 * 60_000;

const exploreOptions = (filters: ExploreFilters) => ({
  queryKey: ['explore', filters],
  queryFn: ({ pageParam }: { pageParam: number }) => api.explore.list({ ...filters, page: pageParam }),
  initialPageParam: 1,
  getNextPageParam: (last: ExplorePage | null) => (last?.hasMore ? last.page + 1 : undefined),
  staleTime: LIST_STALE,
});

export function useExplore(filters: ExploreFilters) {
  return useInfiniteQuery(exploreOptions(filters));
}

/**
 * Loads the first page of the other tabs (same country) quietly, so switching
 * to Communities or Events shows the list at once instead of a spinner.
 */
export function usePrefetchTabs(country: string) {
  const client = useQueryClient();
  useEffect(() => {
    const handle = setTimeout(() => {
      for (const tab of ['activities', 'communities', 'events'] as const) {
        void client.prefetchInfiniteQuery(exploreOptions({ tab, ...(country ? { country } : {}) }));
      }
    }, 1500);
    return () => clearTimeout(handle);
  }, [client, country]);
}

export function useCountries() {
  return useQuery({ queryKey: ['countries'], queryFn: () => api.explore.countries(), staleTime: 86_400_000 });
}

/* ---------------------------------- hearts --------------------------------- */

/** Gatherings cannot be saved, as on the website. */
export const SAVE_TYPE: Record<ExploreCard['type'], SaveType | null> = { ACTIVITY: 'ACTIVITY', EVENT: 'EVENT', COMMUNITY: 'COMMUNITY', GATHERING: null };

export function useSavedIds() {
  const { status } = useSession();
  return useQuery({
    queryKey: ['saved-ids'],
    // "TYPE:id" strings: a plain list survives the on-phone cache.
    queryFn: () => api.saved.ids(),
    enabled: status === 'signedIn',
    staleTime: 60_000,
  });
}

function withKey(list: string[] | undefined, key: string, on: boolean): string[] {
  const rest = (list ?? []).filter((item) => item !== key);
  return on ? [...rest, key] : rest;
}

/** Toggles a heart: shown at once, put back if the server refuses. */
export function useToggleSaved() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ type, id }: { type: SaveType; id: string }) => api.saved.toggle(type, id),
    onMutate: async ({ type, id }) => {
      await queryClient.cancelQueries({ queryKey: ['saved-ids'] });
      const before = queryClient.getQueryData<string[]>(['saved-ids']);
      const key = `${type}:${id}`;
      queryClient.setQueryData(['saved-ids'], withKey(before, key, !(before ?? []).includes(key)));
      return { before };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(['saved-ids'], context?.before ?? []);
    },
    // The server's answer is the truth.
    onSuccess: (result, { type, id }) => {
      queryClient.setQueryData(['saved-ids'], withKey(queryClient.getQueryData<string[]>(['saved-ids']), `${type}:${id}`, result.saved));
    },
  });
}

/* --------------------------------- display --------------------------------- */

/** "Sat 14 Dec, 07:00 GMT+3 (05:00 your time)": the venue's clock with its label, as on the website. */
export function formatWhen(iso: string, locale = 'en-GB', venueTz?: string | null, yourTime?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return venueWhen(iso, venueTz, { locale, yourTime });
  } catch {
    return date.toLocaleString(locale);
  }
}
