import { Router } from 'express';
import { FOOTBALL_LEAGUES } from '@enhakkore/shared';
import { ApiError, route } from '../lib/http';
import { allLeagues, fixturesOn, leagueOverview, liveFixtures, searchTeams, sportsConnected, SportsUnavailable, standings, team } from '../services/liveSports';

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

sportsPublic.get('/sports/status', route(async (_req, res) => res.json({ connected: sportsConnected(), provider: 'API-Football' })));

/** Followed leagues and competitions (names always; logos and seasons when connected). */
sportsPublic.get(
  '/sports/leagues',
  route(async (_req, res) => {
    if (!sportsConnected()) return res.json({ available: false, connected: false, items: FOOTBALL_LEAGUES.map((l) => ({ slug: l.slug, name: l.name, shortName: l.shortName, level: l.level, country: l.country, logo: null })) });
    const items = await allLeagues();
    res.json({ available: true, connected: true, items });
  }),
);
sportsPublic.get('/sports/live', guarded(async () => ({ items: await liveFixtures() })));
sportsPublic.get('/sports/fixtures', guarded(async (req) => ({ date: day(req.query.date), items: await fixturesOn(day(req.query.date), typeof req.query.league === 'string' ? req.query.league : undefined) })));
sportsPublic.get(
  '/sports/leagues/:slug',
  guarded(async (req) => {
    if (!FOOTBALL_LEAGUES.some((l) => l.slug === req.params.slug)) throw ApiError.notFound('That competition is not followed.');
    const [overview, table] = await Promise.all([leagueOverview(req.params.slug), standings(req.params.slug)]);
    return { ...overview, standings: table.groups };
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
