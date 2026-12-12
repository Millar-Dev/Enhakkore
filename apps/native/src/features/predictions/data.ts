import type { PredictionMatch, PredictionStatus } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/core/api';

/**
 * Predictions in the app, store-safe: the team's match predictions (the pick
 * and the analysis), kick-off, live score and the result. No odds,
 * bookmakers, stakes or booking codes are shown in the app (Google Play and
 * Apple treat those as betting companion features); the website keeps them.
 */

export type PredictionsTab = 'today' | 'upcoming' | 'live' | 'results';
export const PREDICTION_TABS: readonly PredictionsTab[] = ['today', 'upcoming', 'live', 'results'];

const feedOptions = (tab: PredictionsTab, league?: string) => ({
  queryKey: ['predictions', 'feed', tab, league ?? ''],
  queryFn: () => api.predictions.feed(tab, league),
  // Shown from the phone straight away and refreshed quietly after 2 minutes.
  staleTime: tab === 'live' ? 30_000 : 2 * 60_000,
  // Live scores move; other tabs change when the team posts or settles.
  refetchInterval: tab === 'live' ? 60_000 : (false as const),
});

export function useFeed(tab: PredictionsTab, league?: string) {
  return useQuery(feedOptions(tab, league));
}

/** Loads today's predictions in the background soon after the app opens, so the tab is ready. */
export function usePrefetchPredictions() {
  const client = useQueryClient();
  useEffect(() => {
    const handle = setTimeout(() => void client.prefetchQuery(feedOptions('today')), 3500);
    return () => clearTimeout(handle);
  }, [client]);
}

export function useMatch(id: string) {
  return useQuery({ queryKey: ['predictions', 'match', id], queryFn: () => api.predictions.match(id), refetchInterval: 60_000 });
}

export function useCommunity() {
  return useQuery({ queryKey: ['predictions', 'community'], queryFn: api.predictions.community, staleTime: 5 * 60_000 });
}

export type Tone = 'pending' | 'won' | 'lost' | 'neutral';

/** How a pick's result is shown. */
export function statusTone(status: PredictionStatus): Tone {
  if (status === 'WON') return 'won';
  if (status === 'LOST') return 'lost';
  if (status === 'VOID' || status === 'POSTPONED') return 'neutral';
  return 'pending';
}

/** The i18n key for a result. Unknown values show as pending. */
export function statusKey(status: PredictionStatus): string {
  const known = ['PENDING', 'WON', 'LOST', 'VOID', 'POSTPONED', 'UNDER_REVIEW'];
  return `predictions.status.${known.includes(status) ? status : 'PENDING'}`;
}

/** Live, finished, or not started, from the data provider's status. */
export function matchPhase(m: PredictionMatch, now = Date.now()): 'live' | 'finished' | 'scheduled' {
  const s = (m.status ?? '').toUpperCase();
  if (['FT', 'AET', 'PEN', 'FINISHED', 'MATCH FINISHED', 'AWD', 'WO'].includes(s)) return 'finished';
  if (['LIVE', '1H', '2H', 'HT', 'ET', 'BT', 'P', 'IN PLAY'].includes(s)) return 'live';
  const kick = new Date(m.kickoffAt).getTime();
  // Same rule as the website: no status from the provider yet, within 150 minutes of kick-off.
  if (kick <= now && now - kick < 150 * 60_000 && (s === 'NS' || s === '')) return 'live';
  if (m.score.home != null && m.score.away != null && kick < now) return 'finished';
  return 'scheduled';
}

/** "2 – 1", or null before there is a score. */
export function scoreLine(m: PredictionMatch): string | null {
  return m.score.home != null && m.score.away != null ? `${m.score.home} – ${m.score.away}` : null;
}

/** "Sat 14 Dec · 18:30" in the phone's time zone. */
export function kickoff(iso: string, locale = 'en-GB'): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} · ${time}`;
}
