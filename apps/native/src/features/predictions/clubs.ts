import type { SportsFixture } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * Teams & Clubs in the app: live scores, fixtures and results by day, and
 * league tables, from the same public endpoints as the website. Saved
 * answers show at once and refresh quietly in the background. When the
 * sports data service is not connected the API says so (available:false)
 * and the screen says so too; nothing is invented.
 */

export type ClubsTab = 'live' | 'fixtures' | 'tables';
export const CLUBS_TABS: readonly ClubsTab[] = ['live', 'fixtures', 'tables'];

export function useLeagues() {
  return useQuery({ queryKey: ['sports', 'leagues'], queryFn: api.sports.leagues, staleTime: 30 * 60_000 });
}

export function useLive(enabled = true) {
  return useQuery({ queryKey: ['sports', 'live'], queryFn: api.sports.live, enabled, staleTime: 30_000, refetchInterval: enabled ? 60_000 : false });
}

export function useFixtures(date: string, league: string, isToday: boolean) {
  return useQuery({
    queryKey: ['sports', 'fixtures', date, league],
    queryFn: () => api.sports.fixtures(date, league || undefined),
    // Today's scores move; other days change rarely.
    staleTime: isToday ? 60_000 : 10 * 60_000,
    refetchInterval: isToday ? 60_000 : false,
  });
}

export function useStandings(slug: string) {
  return useQuery({ queryKey: ['sports', 'standings', slug], queryFn: () => api.sports.standings(slug), enabled: !!slug, staleTime: 15 * 60_000 });
}

/** "2026-12-12" for the phone's own calendar day. */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Seven days: three before today, today, three after. Offset 0 is today. */
export function weekDays(now = new Date()): { value: string; offset: number; date: Date }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const offset = i - 3;
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    return { value: localDay(date), offset, date };
  });
}

/** Matches grouped by competition, keeping the order they came in. */
export function byLeague(items: SportsFixture[]): { league: SportsFixture['league']; rows: SportsFixture[] }[] {
  const groups = new Map<string, { league: SportsFixture['league']; rows: SportsFixture[] }>();
  for (const f of items) {
    const key = String(f.league.id);
    const g = groups.get(key) ?? { league: f.league, rows: [] };
    g.rows.push(f);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** What the left column shows: the minute or HT when live, FT, a stopped-match code, or the kick-off time. */
export function matchState(f: SportsFixture, locale = 'en-GB'): { text: string; kind: 'live' | 'done' | 'time' } {
  if (f.live) return { text: f.status === 'HT' ? 'HT' : f.minute != null ? `${f.minute}′` : 'LIVE', kind: 'live' };
  if (f.finished) return { text: 'FT', kind: 'done' };
  if (['PST', 'CANC', 'ABD', 'SUSP', 'AWD', 'WO'].includes(f.status)) return { text: f.status, kind: 'done' };
  return { text: new Date(f.date).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false }), kind: 'time' };
}

/** "+3", "0", "-2". */
export const goalDiff = (n: number) => (n > 0 ? `+${n}` : String(n));
