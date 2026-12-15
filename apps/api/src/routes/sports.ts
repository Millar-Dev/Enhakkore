import { Router } from 'express';
import { COUNTRIES, FOOTBALL_LEAGUES, SCORE_SPORTS, zonedDate } from '@enhakkore/shared';
import type { Request, Response } from 'express';
import { pickedDay } from '../lib/localDays';
import { useMemberZone } from '../lib/memberZone';
import { coverageOf } from '../services/sportsDb';
import { ApiError, route } from '../lib/http';
import { fixturesOn, leaguePage, liveFixtures, matchDetail, OTHER_SPORTS, quota, searchTeams, sportGamesOn, sportKnown, sportLeagues, sportLive, sportsConnected, sportsProvider, lastProblem, SportsUnavailable, sportStandings, standings, team } from '../services/liveSports';
import { liveSpacingMs } from '../services/liveFeed';
import { leaguesList } from '../services/leaguesList';

/**
 * Teams & Clubs — live sporting information (scores, fixtures, results,
 * standings, teams). Read-only and public. No communities here: fan
 * communities live in Communities.
 */
export const sportsPublic = Router();

/** Answers {available:false, reason} instead of inventing anything when the provider is not connected or fails. */
function guarded<T>(fn: (req: Request, res: Response) => Promise<T>) {
  return route(async (req, res) => {
    try {
      res.json({ available: true, ...(await fn(req, res)) });
    } catch (error) {
      if (error instanceof SportsUnavailable) return res.json({ available: false, connected: sportsConnected(), reason: error.message });
      throw error;
    }
  });
}
/**
 * The member's local day asked for (?date=YYYY-MM-DD), else their today, with
 * their zone (saved → X-Time-Zone → Dar es Salaam). Providers are still asked
 * per UTC day; the day is composed from the overlapping UTC days.
 */
async function memberDay(req: Request, res: Response) {
  const zone = await useMemberZone(req, res);
  const v = req.query.date;
  const date = (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? pickedDay(v, 'date') : null) ?? zonedDate(Date.now(), zone);
  return { date, zone };
}

sportsPublic.get('/sports/status', route(async (_req, res) => res.json({ connected: sportsConnected(), provider: sportsProvider(), lastProblem, plan: { requestsPerDay: quota.perDay, requestsLeftToday: quota.remainingToday, requestsPerMinute: quota.perMinute, liveRefreshSeconds: Math.round(liveSpacingMs(Number(process.env.LIVE_SCORES_INTERVAL_MS) || 15_000) / 1000) } })));

/** Followed leagues and competitions (names always; logos and seasons when connected). */
sportsPublic.get(
  '/sports/leagues',
  route(async (_req, res) => {
    if (!sportsConnected()) return res.json({ available: false, connected: false, items: FOOTBALL_LEAGUES.map((l) => ({ slug: l.slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, countryName: l.country ? COUNTRIES.find((c) => c.code === l.country)?.name ?? null : null, logo: null, coverage: null })) });
    // Each league with its country's name and, once the coverage check has run, how much the provider holds.
    const items = (await leaguesList()).map((l) => ({ ...l, countryName: l.country ? COUNTRIES.find((c) => c.code === l.country)?.name ?? null : null, coverage: coverageOf(l.slug)?.coverage ?? null }));
    res.json({ available: true, connected: true, items });
  }),
);
sportsPublic.get('/sports/live', guarded(async () => ({ items: await liveFixtures() })));
sportsPublic.get(
  '/sports/fixtures',
  guarded(async (req, res) => {
    const { date, zone } = await memberDay(req, res);
    return { date, timeZone: zone, items: await fixturesOn(date, typeof req.query.league === 'string' && req.query.league ? req.query.league : undefined, req.query.all === '1', zone) };
  }),
);
sportsPublic.get(
  '/sports/leagues/:slug',
  guarded(async (req) => {
    if (!FOOTBALL_LEAGUES.some((l) => l.slug === req.params.slug)) throw ApiError.notFound('That competition is not followed.');
    // Each part of the page says whether it has data, has none, or could not be read; ?season= picks a season.
    const season = typeof req.query.season === 'string' ? req.query.season : null;
    return leaguePage(req.params.slug, season);
  }),
);
sportsPublic.get('/sports/standings/:slug', guarded(async (req) => standings(req.params.slug)));
sportsPublic.get(
  '/sports/teams/:id',
  guarded(async (req) => {
    const t = await team(Number(req.params.id));
    if (!t) throw ApiError.notFound('That team was not found.');
    return t;
  }),
);
sportsPublic.get('/sports/search', guarded(async (req) => ({ teams: await searchTeams(String(req.query.q ?? '')) })));

/** One football match in detail: score, minute, events, lineups, statistics (also pushed live over the socket). */
sportsPublic.get(
  '/sports/match/:id',
  guarded(async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw ApiError.notFound();
    const d = await matchDetail(id);
    if (!d) throw ApiError.notFound('That match was not found.');
    return d;
  }),
);

/** Sports covered besides football. */
sportsPublic.get('/sports/sports', route(async (_req, res) => res.json({ connected: sportsConnected(), items: SCORE_SPORTS.filter((x) => x.key === 'football' || sportKnown(x.key)).map((x) => ({ key: x.key, label: x.label, emoji: x.emoji })) })));

const sportOf = (s: string | undefined) => {
  if (!s || !sportKnown(s)) throw ApiError.notFound('That sport is not covered.');
  return s;
};
sportsPublic.get('/sports/s/:sport/live', guarded(async (req) => ({ items: await sportLive(sportOf(req.params.sport)) })));
sportsPublic.get(
  '/sports/s/:sport/games',
  guarded(async (req, res) => {
    const sport = sportOf(req.params.sport);
    const { date, zone } = await memberDay(req, res);
    return { date, timeZone: zone, items: await sportGamesOn(sport, date, { all: req.query.all === '1', league: typeof req.query.league === 'string' && req.query.league ? req.query.league : undefined, zone }) };
  }),
);
sportsPublic.get('/sports/s/:sport/leagues', guarded(async (req) => ({ items: await sportLeagues(sportOf(req.params.sport)) })));
sportsPublic.get('/sports/s/:sport/standings/:slug', guarded(async (req) => sportStandings(sportOf(req.params.sport), req.params.slug!)));
