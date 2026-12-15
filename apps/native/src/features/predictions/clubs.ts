import type { SportsFixture, SportsLeague, SportsLeagueOverview } from '@enhakkore/api-client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';
import { localDayStrip } from '@enhakkore/shared';
import { memberTimeZone } from '@/core/timeZone';

/**
 * Teams & Clubs in the app: live scores, fixtures and results by day, and
 * league tables, from the same public endpoints as the website. Saved
 * answers show at once and refresh quietly in the background. When the
 * sports data service is not connected the API says so (available:false)
 * and the screen says so too; nothing is invented.
 */

export type ClubsTab = 'live' | 'fixtures' | 'tables' | 'teams' | 'leagues';
export const CLUBS_TABS: readonly ClubsTab[] = ['live', 'fixtures', 'tables', 'teams', 'leagues'];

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

/** A league page for one season (none = the competition's own current season); the previous season's page stays on screen while another loads. */
export function useLeague(slug: string, season: string | null = null) {
  return useQuery({ queryKey: ['sports', 'league', slug, season ?? 'current'], queryFn: () => api.sports.league(slug, season), enabled: !!slug, staleTime: 10 * 60_000, placeholderData: keepPreviousData });
}

export type LeagueTab = 'table' | 'fixtures' | 'results' | 'teams';
export const LEAGUE_TABS: LeagueTab[] = ['table', 'fixtures', 'results', 'teams'];

/** What each part of a league page holds. Older servers send no `sections`: work it out from the data. */
export function leagueSections(d: SportsLeagueOverview): Record<LeagueTab, 'ok' | 'empty' | 'error'> {
  if (d.sections) return d.sections;
  const st = (n: number): 'ok' | 'empty' => (n ? 'ok' : 'empty');
  return { table: st(d.standings.reduce((n, g) => n + g.rows.length, 0)), fixtures: st(d.upcoming.length), results: st(d.results.length), teams: st(d.teams.length) };
}

/** Only the tabs that have something to show, in the usual order. */
export function leagueTabs(d: SportsLeagueOverview): LeagueTab[] {
  const s = leagueSections(d);
  return LEAGUE_TABS.filter((k) => s[k] === 'ok');
}

/**
 * What a league page says when no tab has data: the provider could not be read (try again),
 * the provider does not hold the competition, or nothing is published for the season.
 */
export function leagueEmptyKind(d: SportsLeagueOverview): 'unavailable' | 'notCovered' | 'nothing' | null {
  const s = leagueSections(d);
  if (LEAGUE_TABS.some((k) => s[k] === 'ok')) return null;
  if (LEAGUE_TABS.some((k) => s[k] === 'error')) return 'unavailable';
  if (d.covered === false) return 'notCovered';
  return 'nothing';
}

/** Parts that could not be read while others show (a gentle note, with retry). */
export const failedParts = (d: SportsLeagueOverview) => LEAGUE_TABS.filter((k) => leagueSections(d)[k] === 'error');

/** Short line under a league's name: country (or continental/international) and season. */
export function leagueLine(l: SportsLeague, levelLabel: (level: string) => string | null): string | null {
  const where = l.countryName ?? (l.country ? null : levelLabel(l.level));
  const season = l.seasonLabel ?? (l.season ? String(l.season) : null);
  return [where, season].filter(Boolean).join(' · ') || null;
}

export function useTeam(id: string) {
  return useQuery({ queryKey: ['sports', 'team', id], queryFn: () => api.sports.team(id), enabled: !!id, staleTime: 10 * 60_000 });
}

/** Team search, from three letters on. */
export function useTeamSearch(q: string) {
  const term = q.trim();
  return useQuery({ queryKey: ['sports', 'search', term.toLowerCase()], queryFn: () => api.sports.search(term), enabled: term.length >= 3, staleTime: 60 * 60_000 });
}

/** One match in detail; refreshed every 30 seconds while it is being played. */
export function useMatchDetail(id: string) {
  return useQuery({
    queryKey: ['sports', 'match', id],
    queryFn: () => api.sports.match(id),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && d.available && d.fixture.live ? 30_000 : false;
    },
  });
}

/** A match page exists only for the data service's own numeric match ids. */
export const hasMatchPage = (f: Pick<SportsFixture, 'id'>) => /^[1-9]\d*$/.test(String(f.id));

/** The search box finds teams (from the data service) and followed leagues (by name). */
export function matchLeagues<L extends { name: string; shortName: string | null; country: string | null; countryName?: string | null }>(leagues: L[], q: string): L[] {
  const term = q.trim().toLowerCase();
  if (term.length < 2) return [];
  return leagues.filter((l) => [l.name, l.shortName, l.country, l.countryName].some((v) => v?.toLowerCase().includes(term)));
}

/** "Goal", "Card"… → an emoji for the match timeline. */
export function eventIcon(type: string, detail: string): string {
  if (/goal/i.test(type)) return /own/i.test(detail) ? '⚽️ (OG)' : /pen/i.test(detail) ? '⚽️ (P)' : '⚽️';
  if (/card/i.test(type)) return /red/i.test(detail) ? '🟥' : '🟨';
  if (/sub/i.test(type)) return '🔁';
  if (/var/i.test(type)) return '📺';
  return '•';
}

/** "2026-12-12" for the phone's own calendar day. */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Seven days: three before today, today, three after, on the member's calendar
 * (account time zone → phone). Offset 0 is today. `date` is noon UTC of that
 * calendar day: format it with timeZone 'UTC' to get the same day back.
 */
export function weekDays(now: Date = new Date(), zone: string = memberTimeZone()): { value: string; offset: number; date: Date }[] {
  return localDayStrip(zone, -3, 7, now).map((value, i) => ({ value, offset: i - 3, date: new Date(`${value}T12:00:00Z`) }));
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
