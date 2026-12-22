import type { Recap, RecapFilter, RecapPage } from '@enhakkore/api-client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * Activity recaps: the same /recaps feed, reactions and comments as the
 * website. Posting a recap (picking photos and videos) happens in the app too,
 * on /recaps/new (NewRecapScreen), opened from the activity's Recap tab.
 */

export const recapsKey = (filter: RecapFilter = {}) => ['recaps', filter.activity ?? '', filter.user ?? '', filter.community ?? ''];

export function useRecaps(filter: RecapFilter, limit = 12, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...recapsKey(filter), limit],
    queryFn: ({ pageParam }) => api.recaps.list({ ...filter, limit, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: RecapPage) => nextCursor(last),
    enabled,
  });
}

export function nextCursor(page: RecapPage | null | undefined): string | undefined {
  // An empty reply (no page at all) means there is nothing more to load, not a crash.
  return page?.hasMore && page.next ? page.next : undefined;
}

/**
 * The recap's own screen. The activity's address goes with it: someone who opened a private activity
 * with its link can then open its recaps and comments too.
 */
export function recapPath(recap: Pick<Recap, 'id' | 'activity'>): string {
  return `/recaps/${encodeURIComponent(recap.id)}?activity=${encodeURIComponent(recap.activity.slug)}`;
}

/** Each recap once, even when pages overlap after a new post. */
export function flattenRecaps(pages: RecapPage[] | undefined): Recap[] {
  const seen = new Set<string>();
  return (pages ?? []).flatMap((p) => p?.items ?? []).filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

/** Shown at once when tapped; the server's answer replaces it. */
export function toggleReaction(reactions: Record<string, number>, mine: string[], emoji: string): { reactions: Record<string, number>; mine: string[] } {
  const had = mine.includes(emoji);
  return {
    mine: had ? mine.filter((e) => e !== emoji) : [...mine, emoji],
    reactions: { ...reactions, [emoji]: Math.max(0, (reactions[emoji] ?? 0) + (had ? -1 : 1)) },
  };
}

/** "5m", "3h", "2d", then the date. Keys under recaps.ago. */
export function agoParts(iso: string, now = Date.now()): { key: 'now' | 'minutes' | 'hours' | 'days'; count: number } | { date: Date } {
  const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return { key: 'now', count: 0 };
  if (mins < 60) return { key: 'minutes', count: mins };
  if (mins < 60 * 24) return { key: 'hours', count: Math.floor(mins / 60) };
  if (mins < 60 * 24 * 7) return { key: 'days', count: Math.floor(mins / 1440) };
  return { date: new Date(iso) };
}

/** A still frame for Cloudinary videos (same file, .jpg); none for other hosts. */
export function videoPoster(url: string): string | null {
  if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(url)) return null;
  return url.replace(/\.(mp4|webm|mov|m4v)(\?.*)?$/i, '.jpg');
}
