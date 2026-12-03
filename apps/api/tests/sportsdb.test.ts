import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setSportsDbFetch } from '../src/services/sportsDb';
import { startApi, type Api } from './helpers';

/** With a paid TheSportsDB key, live scores, fixtures, standings and match detail come from TheSportsDB. */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let api: Api;
const urls: string[] = [];
const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const ev = (over: Record<string, unknown>) => ({ idEvent: '501', idLeague: '4328', strLeague: 'English Premier League', idHomeTeam: '133604', idAwayTeam: '133602', strHomeTeam: 'Arsenal', strAwayTeam: 'Liverpool', strHomeTeamBadge: 'a.png', strAwayTeamBadge: 'l.png', intHomeScore: '2', intAwayScore: '1', strTimestamp: `${today}T12:00:00`, strStatus: 'FT', strVenue: 'Emirates', ...over });

before(async () => {
  api = await startApi();
  process.env.THESPORTSDB_KEY = 'sdbkey';
  setSportsDbFetch(async (url, init) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/api/v2/json/livescore/soccer')) {
      assert.equal((init?.headers as Record<string, string>)['X-API-KEY'], 'sdbkey');
      return json({ livescore: [ev({ idEvent: '502', strStatus: '2H', strProgress: '67', intHomeScore: '1', intAwayScore: '0' }), ev({ idEvent: '503', strLeague: 'Some Other League', idLeague: '9999', strStatus: '1H' })] });
    }
    if (u.includes('all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }, { idLeague: '4387', strLeague: 'NBA', strSport: 'Basketball' }] });
    if (u.includes('eventsday.php') && u.includes('s=Soccer')) return u.includes(`d=${today}`) ? json({ events: [ev({}), ev({ idEvent: '504', strLeague: 'Some Other League', idLeague: '9999' }), ev({ idEvent: '505', strStatus: 'NS', intHomeScore: null, intAwayScore: null, strTimestamp: `${today}T18:00:00` })] }) : json({ events: null });
    if (u.includes('eventsday.php') && u.includes('s=Cricket')) return json({ events: u.includes(`d=${today}`) ? [ev({ idEvent: '701', idLeague: '4460', strLeague: 'Indian Premier League', strHomeTeam: 'Mumbai Indians', strAwayTeam: 'Chennai Super Kings', strStatus: 'FT', intHomeScore: '187/5', intAwayScore: '180/9' })] : null });
    if (u.includes('/api/v2/json/livescore/basketball')) return json({ livescore: [ev({ idEvent: '602', idLeague: '4387', strLeague: 'NBA', strHomeTeam: 'Bulls', strAwayTeam: 'Heat', strStatus: 'Q2', intHomeScore: '40', intAwayScore: '38' }), ev({ idEvent: '603', idLeague: '4387', strLeague: 'NBA', strHomeTeam: 'Nets', strAwayTeam: 'Knicks', strStatus: 'NS', intHomeScore: null, intAwayScore: null })] });
    if (u.includes('eventsday.php') && u.includes('s=Basketball')) return json({ events: u.includes(`d=${today}`) ? [ev({ idEvent: '601', idLeague: '4387', strLeague: 'NBA', strHomeTeam: 'Lakers', strAwayTeam: 'Celtics', strStatus: 'Q3', intHomeScore: '70', intAwayScore: '66' })] : null });
    if (u.includes('lookupleague.php?id=4328')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strCurrentSeason: '2026-2027', strBadge: 'epl.png' }] });
    if (u.includes('lookuptable.php?l=4328&s=2026-2027')) return json({ table: [{ intRank: '2', idTeam: '133602', strTeam: 'Liverpool', intPlayed: '14', intWin: '9', intDraw: '3', intLoss: '2', intGoalsFor: '30', intGoalsAgainst: '14', intGoalDifference: '16', intPoints: '30' }, { intRank: '1', idTeam: '133604', strTeam: 'Arsenal', intPlayed: '14', intWin: '10', intDraw: '3', intLoss: '1', intGoalsFor: '28', intGoalsAgainst: '9', intGoalDifference: '19', intPoints: '33' }] });
    if (u.includes('lookupevent.php?id=501')) return json({ events: [ev({ strSeason: '2026-2027', strOfficial: 'M. Oliver' })] });
    if (u.includes('searchevents.php?e=Arsenal_vs_Liverpool')) return json({ event: [ev({ idEvent: '401', strTimestamp: '2026-03-01T15:00:00', intHomeScore: '3', intAwayScore: '3' }), ev({ idEvent: '402', idHomeTeam: '999', strTimestamp: '2025-03-01T15:00:00' })] });
    if (u.includes('searchevents.php?e=Liverpool_vs_Arsenal')) return json({ event: [ev({ idEvent: '403', idHomeTeam: '133602', idAwayTeam: '133604', strHomeTeam: 'Liverpool', strAwayTeam: 'Arsenal', strTimestamp: '2026-09-01T15:00:00', intHomeScore: '0', intAwayScore: '1' })] });
    if (u.includes('eventslast.php?id=133604')) return json({ results: [ev({ idEvent: '410', idAwayTeam: '777', strAwayTeam: 'Spurs', strTimestamp: '2026-11-20T15:00:00', intHomeScore: '2', intAwayScore: '0' })] });
    if (u.includes('lookuptimeline.php?id=501')) return json({ timeline: [{ strTimeline: 'Goal', strTimelineDetail: 'Normal Goal', strHome: 'Yes', strPlayer: 'Saka', intTime: '23', idTeam: '133604' }] });
    if (u.includes('lookuplineup.php')) return json({ lineup: null });
    if (u.includes('lookupeventstats.php')) return json({ eventstats: [{ strStat: 'Shots on Goal', intHome: '6', intAway: '3' }] });
    return json({}, 404);
  });
});
after(async () => {
  delete process.env.THESPORTSDB_KEY;
  setSportsDbFetch(null);
  await api.close();
});

describe('live sports from TheSportsDB', () => {
  test('status names the provider; live scores only for followed leagues, with the minute', async () => {
    const st = await api.request('GET', '/public/sports/status');
    assert.equal(st.body.connected, true);
    assert.equal(st.body.provider, 'TheSportsDB');
    const live = await api.request('GET', '/public/sports/live');
    assert.equal(live.status, 200);
    assert.deepEqual(live.body.items.map((f: { id: number }) => f.id), [502]);
    assert.equal(live.body.items[0].minute, 67);
    assert.equal(live.body.items[0].live, true);
    assert.equal(live.body.items[0].league.slug, 'premier-league');
    assert.ok(!urls.some((u) => u.includes('/v2/') && u.includes('sdbkey')), 'v2 key goes in a header, not the address');
  });

  test('a day of fixtures: followed leagues, finished with score, scheduled without one', async () => {
    const r = await api.request('GET', `/public/sports/fixtures?date=${today}`);
    assert.equal(r.status, 200);
    const ids = r.body.items.map((f: { id: number }) => f.id);
    assert.deepEqual(ids, [501, 505]);
    const [done, later] = r.body.items;
    assert.equal(done.finished, true);
    assert.deepEqual(done.score, { home: 2, away: 1 });
    assert.equal(later.finished, false);
    assert.deepEqual(later.score, { home: null, away: null });
  });

  test('standings in order, and a match with its goals and statistics', async () => {
    const s = await api.request('GET', '/public/sports/standings/premier-league');
    assert.equal(s.status, 200);
    assert.deepEqual(s.body.groups[0].rows.map((r: { team: { name: string } }) => r.team.name), ['Arsenal', 'Liverpool']);
    assert.equal(s.body.groups[0].rows[0].points, 33);
    const m = await api.request('GET', '/public/sports/match/501');
    assert.equal(m.status, 200);
    assert.equal(m.body.events[0].player, 'Saka');
    assert.equal(m.body.events[0].type, 'Goal');
    assert.equal(m.body.statistics[0].items[0].value, '6');
    // Head-to-head: both venues, newest first, only these two teams.
    assert.deepEqual(m.body.h2h.map((f: { id: number }) => f.id), [403, 401]);
    assert.deepEqual(m.body.form.home.map((f: { id: number }) => f.id), [410]);
    assert.deepEqual(m.body.form.away, []);
    assert.deepEqual(m.body.table[0].rows.map((r: { team: { name: string } }) => r.team.name), ['Arsenal', 'Liverpool']);
    assert.equal(m.body.info.referee, 'M. Oliver');
    assert.equal(m.body.sport, 'football');
  });

  test('every league on request, the followed ones first', async () => {
    const r = await api.request('GET', `/public/sports/fixtures?date=${today}&all=1`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.items.map((f: { id: number }) => f.id), [501, 505, 504]);
    assert.equal(r.body.items[2].league.slug, null);
    assert.ok(r.body.items[0].league.rank < r.body.items[2].league.rank);
  });

  test('every sport is offered; cricket keeps its written score; NBA live from the live feed', async () => {
    const list = await api.request('GET', '/public/sports/sports');
    assert.deepEqual(list.body.items.map((x: { key: string }) => x.key), ['football', 'basketball', 'american-football', 'baseball', 'hockey', 'rugby', 'cricket', 'volleyball', 'handball']);
    const c = await api.request('GET', `/public/sports/s/cricket/games?date=${today}`);
    assert.equal(c.status, 200);
    assert.equal(c.body.items[0].league.slug, 'ipl');
    assert.deepEqual(c.body.items[0].score, { home: '187/5', away: '180/9' });
    const live = await api.request('GET', '/public/sports/s/basketball/live');
    assert.deepEqual(live.body.items.map((f: { id: number }) => f.id), [602]);
    assert.equal(live.body.items[0].status, 'Q2');
  });

  test('other sports: a day of NBA games with the live one marked', async () => {
    const r = await api.request('GET', `/public/sports/s/basketball/games?date=${today}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.items[0].league.slug, 'nba');
    assert.equal(r.body.items[0].live, true);
    assert.deepEqual(r.body.items[0].score, { home: 70, away: 66 });
  });
});
