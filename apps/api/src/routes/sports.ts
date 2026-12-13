import { Router } from 'express';
import { COUNTRIES, FOOTBALL_LEAGUES, SCORE_SPORTS } from '@enhakkore/shared';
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
function guarded<T>(fn: (req: Parameters<Parameters<typeof route>[0]>[0]) => Promise<T>) {
  return route(async (req, res) => {
    try {
      res.json({ available: true, ...(await fn(req)) });
    } catch (error) {
      if (error instanceof SportsUnavailable) return res.json({ available: false, connected: sportsConnected(), reason: error.message });
      throw error;
    }
  });
}
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10));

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
sportsPublic.get('/sports/fixtures', guarded(async (req) => ({ date: day(req.query.date), items: await fixturesOn(day(req.query.date), typeof req.query.league === 'string' && req.query.league ? req.query.league : undefined, req.query.all === '1') })));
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
sportsPublic.get('/sports/s/:sport/games', guarded(async (req) => ({ date: day(req.query.date), items: await sportGamesOn(sportOf(req.params.sport), day(req.query.date), { all: req.query.all === '1', league: typeof req.query.league === 'string' && req.query.league ? req.query.league : undefined }) })));
sportsPublic.get('/sports/s/:sport/leagues', guarded(async (req) => ({ items: await sportLeagues(sportOf(req.params.sport)) })));
sportsPublic.get('/sports/s/:sport/standings/:slug', guarded(async (req) => sportStandings(sportOf(req.params.sport), req.params.slug!)));
