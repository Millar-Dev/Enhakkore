import type { GamingGameTile, GamingMatchCard, GamingUnlock } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';

/**
 * Gaming Hub data: the same public endpoints as the website's Gaming Hub
 * (/public/gaming/hub, /games/:slug, /communities). Communities come first;
 * tournaments and leaderboards stay locked until the gaming communities reach
 * the threshold the server reports, exactly as on the website.
 */

const STALE = 5 * 60_000;

export function useGamingHub() {
  return useQuery({ queryKey: ['gaming', 'hub'], queryFn: () => api.gaming.hub(), staleTime: STALE });
}

export function useGame(slug: string) {
  return useQuery({ queryKey: ['gaming', 'game', slug], queryFn: () => api.gaming.game(slug), staleTime: STALE });
}

export type CommunityFilters = { game?: string; genre?: string; q?: string };

export function useGamingCommunities(filters: CommunityFilters) {
  return useQuery({ queryKey: ['gaming', 'communities', filters], queryFn: () => api.gaming.communities(filters), staleTime: STALE });
}

/** Locked only when the server says so; no answer means nothing is hidden by mistake. */
export const isLocked = (unlock?: GamingUnlock | null) => !!unlock && !unlock.unlocked;

/** Featured games first, then the most players, as the website's "Popular games". */
export function popularGames<T extends Pick<GamingGameTile, 'featured' | 'players'>>(games: T[]): T[] {
  return [...games].sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || (b.players ?? 0) - (a.players ?? 0));
}

export function genresOf(games: Pick<GamingGameTile, 'group'>[]): string[] {
  return [...new Set(games.map((g) => g.group).filter((g): g is string => !!g))];
}

/** "Home 2 – 1 Away" once there is a confirmed score, else "Home vs Away". */
export function matchTitle(m: Pick<GamingMatchCard, 'home' | 'away' | 'homeScore' | 'awayScore'>, tbc: string): string {
  const home = m.home?.name ?? tbc;
  const away = m.away?.name ?? tbc;
  return m.homeScore != null && m.awayScore != null ? `${home} ${m.homeScore} – ${m.awayScore} ${away}` : `${home} vs ${away}`;
}

export function shortWhen(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(+d)) return null;
  return d.toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/* -------------------------------- navigation ------------------------------- */

export const openCommunity = (slug: string) => router.push(`/communities/${encodeURIComponent(slug)}` as never);
export const openGame = (slug: string) => router.push(`/gaming/games/${encodeURIComponent(slug)}` as never);
export const openCommunities = (filters: CommunityFilters = {}) =>
  router.push({ pathname: '/gaming/communities', params: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) } as never);
/** A Gaming Hub page the app does not show yet opens in the in-app browser (or in the app once it does). */
export const openWeb = (path: string) => void openLink(`${WEBSITE_URL}${path}`, router);
