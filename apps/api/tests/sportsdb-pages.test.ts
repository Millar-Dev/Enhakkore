import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { auditCoverage, coverageOf, leaguePage, setSportsDbFetch } from '../src/services/sportsDb';

/**
 * League pages show only what TheSportsDB really holds, part by part, and tell a provider failure
 * apart from a competition with nothing published. Competitions with different coverage:
 * Premier League (everything), Copa del Rey (a cup: no table, clubs from its matches),
 * South African Premiership (current season empty, previous season shown), Tanzania Premier
 * League (fixtures fail), Kenyan Premier League (not held by the provider).
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const blank = () => new Response('', { status: 200 });
const later = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const ev = (id: string, league: string, home: [string, string], away: [string, string], date: string, done: boolean) => ({
  idEvent: id, idLeague: league, strLeague: 'x', idHomeTeam: home[0], strHomeTeam: home[1], strHomeTeamBadge: `${home[1]}.png`, idAwayTeam: away[0], strAwayTeam: away[1], strAwayTeamBadge: `${away[1]}.png`,
  intHomeScore: done ? '1' : null, intAwayScore: done ? '0' : null, strTimestamp: `${date}T15:00:00`, strStatus: done ? 'FT' : 'NS',
});
const row = (rank: number, id: string, name: string) => ({ intRank: String(rank), idTeam: id, strTeam: name, strBadge: `${name}.png`, intPlayed: '10', intWin: '5', intDraw: '3', intLoss: '2', intGoalsFor: '15', intGoalsAgainst: '10', intGoalDifference: '5', intPoints: '18' });
let urls: string[] = [];

before(() => {
  process.env.THESPORTSDB_KEY = 'sdbkey';
  setSportsDbFetch(async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/all_leagues.php')) return json({ leagues: [
      { idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' },
      { idLeague: '4483', strLeague: 'Spanish Copa del Rey', strSport: 'Soccer' },
      { idLeague: '4802', strLeague: 'South African Premiership', strSport: 'Soccer' },
      { idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara', strSport: 'Soccer' },
    ] });
    if (u.includes('search_all_leagues.php')) return json({ countries: null });
    if (u.includes('lookupteam.php')) return json({ teams: null });
    const lookup = /lookupleague\.php\?id=(\d+)/.exec(u)?.[1];
    if (lookup) return json({ leagues: [{ idLeague: lookup, strLeague: 'x', strCurrentSeason: '2026-2027', strBadge: `${lookup}.png` }] });
    const seasons = /search_all_seasons\.php\?id=(\d+)/.exec(u)?.[1];
    if (seasons) return json({ seasons: [{ strSeason: '2024-2025' }, { strSeason: '2026-2027' }, { strSeason: '2025-2026' }] });
    // Premier League: everything.
    if (u.includes('lookuptable.php?l=4328&s=2026-2027')) return json({ table: [row(1, '1', 'Arsenal'), row(2, '2', 'Liverpool')] });
    if (u.includes('eventsnextleague.php?id=4328')) return json({ events: [ev('11', '4328', ['1', 'Arsenal'], ['2', 'Liverpool'], later, false)] });
    if (u.includes('eventspastleague.php?id=4328')) return json({ events: [ev('12', '4328', ['2', 'Liverpool'], ['1', 'Arsenal'], '2026-11-01', true)] });
    if (u.includes('lookup_all_teams.php?id=4328')) return json({ teams: [{ idTeam: '1', strTeam: 'Arsenal', strBadge: 'a.png', strCountry: 'England' }, { idTeam: '2', strTeam: 'Liverpool', strBadge: 'l.png', strCountry: 'England' }] });
    if (u.includes('lookuptable.php?l=4328&s=2025-2026')) return json({ table: [row(1, '2', 'Liverpool')] });
    if (u.includes('eventsseason.php?id=4328&s=2025-2026')) return json({ events: [ev('13', '4328', ['1', 'Arsenal'], ['2', 'Liverpool'], '2026-03-01', true)] });
    // Copa del Rey: a cup, no table and no club list; clubs come from its matches.
    if (u.includes('eventsnextleague.php?id=4483')) return json({ events: [ev('21', '4483', ['31', 'Real Madrid'], ['32', 'Getafe'], later, false), ev('22', '4483', ['33', 'Barcelona'], ['31', 'Real Madrid'], later, false)] });
    if (u.includes('eventspastleague.php?id=4483')) return json({ events: null });
    // South African Premiership: the new season has nothing yet; the last one does.
    if (u.includes('eventsseason.php?id=4802&s=2025-2026')) return json({ events: [ev('41', '4802', ['51', 'Sundowns'], ['52', 'Pirates'], '2026-05-01', true)] });
    if (u.includes('lookuptable.php?l=4802&s=2025-2026')) return json({ table: [row(1, '51', 'Sundowns'), row(2, '52', 'Pirates')] });
    // Tanzania: the fixture service fails.
    if (u.includes('eventsnextleague.php?id=5555') || u.includes('eventspastleague.php?id=5555')) return json({}, 500);
    if (u.includes('lookup_all_teams.php?id=5555')) return json({ teams: [{ idTeam: '139753', strTeam: 'Simba', strBadge: 's.png', strCountry: 'Tanzania' }] });
    // Bundesliga: the older club list sends nothing, the newer one has the clubs.
    // Copa del Rey's club list holds every club that ever played in it.
    if (u.includes('/list/teams/4483')) return json({ list: [{ idTeam: '31', strTeam: 'Real Madrid', strCountry: 'Spain' }, { idTeam: '99', strTeam: 'Hercules', strCountry: 'Spain' }] });
    if (u.includes('/list/teams/4331')) return json({ list: [{ idTeam: '61', strTeam: 'Bayern Munich', strBadge: 'b.png', strCountry: 'Germany' }] });
    if (u.includes('lookuptable.php')) return blank();
    return json({});
  });
});
after(() => { delete process.env.THESPORTSDB_KEY; setSportsDbFetch(null); });

describe('league pages show what the provider holds', { concurrency: 1 }, () => {
  test('Premier League: every part, this season\'s clubs with countries, seasons newest first', async () => {
    const p = await leaguePage('premier-league');
    assert.deepEqual(p.sections, { table: 'ok', fixtures: 'ok', results: 'ok', teams: 'ok' });
    assert.equal(p.season, '2026-2027');
    assert.deepEqual(p.seasons, ['2026-2027', '2025-2026', '2024-2025']);
    assert.equal(p.teamsSource, 'table', 'this season\'s clubs, not every club that ever took part');
    assert.equal(p.teams[0]!.country, 'England', 'country added from the provider\'s club list');
    assert.equal(p.showingPrevious, false);
  });

  test('clubs come from the newer list when the older one sends nothing', async () => {
    const p = await leaguePage('bundesliga');
    assert.equal(p.teamsSource, 'official');
    assert.equal(p.teams[0]!.name, 'Bayern Munich');
    assert.equal(p.teams[0]!.country, 'Germany');
    assert.equal(p.officialFrom, 'v1-empty v2');
  });

  test('an earlier season is read from that season\'s matches and table', async () => {
    const p = await leaguePage('premier-league', '2025-2026');
    assert.equal(p.season, '2025-2026');
    assert.equal(p.results.length, 1);
    assert.equal(p.sections.fixtures, 'empty');
    assert.equal(p.standings[0]!.rows.length, 1);
    assert.equal(p.teamsSource, 'table');
    assert.equal(p.teams[0]!.country, null, 'no country is guessed for clubs taken from a table');
  });

  test('Copa del Rey: no table, fixtures only, clubs from its matches without duplicates', async () => {
    const p = await leaguePage('copa-del-rey');
    assert.deepEqual(p.sections, { table: 'empty', fixtures: 'ok', results: 'empty', teams: 'ok' });
    assert.equal(p.teamsSource, 'fixtures');
    assert.deepEqual(p.teams.map((t) => t.name), ['Barcelona', 'Getafe', 'Real Madrid'], 'not the all-time club list');
    assert.equal(p.teams.find((t) => t.name === 'Real Madrid')!.country, 'Spain');
  });

  test('South African Premiership: empty current season shows the previous one, marked', async () => {
    const p = await leaguePage('south-african-premiership');
    assert.equal(p.showingPrevious, true);
    assert.equal(p.season, '2025-2026');
    assert.equal(p.currentSeason, '2026-2027');
    assert.equal(p.sections.table, 'ok');
    assert.equal(p.sections.results, 'ok');
  });

  test('asking for the empty current season keeps it, with nothing invented', async () => {
    const p = await leaguePage('south-african-premiership', '2026-2027');
    assert.equal(p.showingPrevious, false);
    assert.deepEqual(p.sections, { table: 'empty', fixtures: 'empty', results: 'empty', teams: 'empty' });
  });

  test('Tanzania: a failing fixture service is reported as a failure, not as no fixtures', async () => {
    const p = await leaguePage('tanzania-premier-league');
    assert.equal(p.sections.fixtures, 'error');
    assert.equal(p.sections.results, 'error');
    assert.equal(p.sections.teams, 'ok');
    assert.equal(p.sections.table, 'empty');
  });

  test('a league the provider does not hold says so', async () => {
    const p = await leaguePage('kenyan-premier-league');
    assert.equal(p.covered, false);
    assert.deepEqual(Object.values(p.sections), ['empty', 'empty', 'empty', 'empty']);
  });

  test('a malformed season is ignored', async () => {
    const p = await leaguePage('premier-league', '../../etc');
    assert.equal(p.season, '2026-2027');
  });

  test('coverage check sorts leagues into complete, partial, none', async () => {
    await auditCoverage(0);
    assert.equal(coverageOf('premier-league')?.coverage, 'complete');
    assert.equal(coverageOf('copa-del-rey')?.coverage, 'partial');
    assert.equal(coverageOf('tanzania-premier-league')?.coverage, 'partial');
    assert.equal(coverageOf('kenyan-premier-league')?.coverage, 'none');
    const before = urls.length;
    await leaguePage('premier-league');
    assert.equal(urls.length, before, 'pages open from the answers the check already fetched');
  });
});
