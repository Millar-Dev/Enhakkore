import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { leagueInfo, leagueOverview, setSportsDbFetch, standings } from '../src/services/sportsDb';

/**
 * A followed league missing from TheSportsDB's full league list is found
 * among its country's leagues, or failing that through a club known to play
 * in it (Simba for the Tanzania Premier League).
 */
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let urls: string[] = [];

function serve(countryLeagues: { idLeague: string; strLeague: string }[]) {
  urls = [];
  setSportsDbFetch(async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }] });
    if (u.includes('search_all_leagues.php?c=Tanzania')) return json({ countries: countryLeagues });
    if (u.includes('search_all_leagues.php')) return json({ countries: null });
    if (u.includes('lookupteam.php?id=139753')) return json({ teams: [{ idTeam: '139753', strTeam: 'Simba', idLeague: '6666', strLeague: 'Some Tanzanian Name' }] });
    if (u.includes('lookupleague.php?id=5555')) return json({ leagues: [{ idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara', strCurrentSeason: '2026-2027', strBadge: 'tz.png' }] });
    if (u.includes('lookuptable.php')) return new Response('', { status: 200 });
    if (u.includes('eventsnextleague.php?id=5555')) return json({ events: [{ idEvent: '77', idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara', idHomeTeam: '139753', idAwayTeam: '2', strHomeTeam: 'Simba', strAwayTeam: 'Young Africans', strTimestamp: '2026-12-20T13:00:00', strStatus: 'NS' }] });
    if (u.includes('lookupleague.php?id=6666')) return json({ leagues: [{ idLeague: '6666', strLeague: 'Some Tanzanian Name', strCurrentSeason: '2026-2027' }] });
    return json({});
  });
}

/** The country search and club search answers, with the Simba id lookup finding nothing. */
function serveClubs(countryLeagues: { idLeague: string; strLeague: string }[], clubs: Record<string, unknown[]>) {
  urls = [];
  setSportsDbFetch(async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }] });
    if (u.includes('search_all_leagues.php?c=Tanzania')) return json({ leagues: countryLeagues });
    if (u.includes('search_all_leagues.php')) return json({ countries: null });
    if (u.includes('lookupteam.php')) return json({ teams: null });
    const m = u.match(/searchteams\.php\?t=([^&]+)/);
    if (m) return json({ teams: clubs[decodeURIComponent(m[1]!)] ?? null });
    if (u.includes('lookupleague.php')) return json({ leagues: [{ idLeague: u.split('id=')[1], strLeague: 'X', strCurrentSeason: '2026-2027' }] });
    return json({});
  });
}

before(() => { process.env.THESPORTSDB_KEY = 'sdbkey'; });
after(() => { delete process.env.THESPORTSDB_KEY; setSportsDbFetch(null); });

describe('finding followed leagues TheSportsDB names differently', { concurrency: 1 }, () => {
  test('found among the country\'s leagues', async () => {
    serve([{ idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara' }, { idLeague: '5556', strLeague: 'Tanzanian Championship' }]);
    const tz = await leagueInfo('tanzania-premier-league');
    assert.equal(tz.id, 5555);
    assert.equal(tz.seasonLabel, '2026-2027');
    assert.equal((await leagueInfo('tff-championship')).id, 5556);
    assert.ok(!urls.some((u) => u.includes('lookupteam.php')), 'no club lookup once the name matched');
  });

  test('found through Simba when no league name matches', async () => {
    serve([]);
    const tz = await leagueInfo('tanzania-premier-league');
    assert.equal(tz.id, 6666);
  });

  test('looked up once a day, not on every page', async () => {
    serve([{ idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara' }]);
    await leagueInfo('tanzania-premier-league');
    const first = urls.filter((u) => u.includes('search_all_leagues')).length;
    await leagueInfo('tanzania-premier-league');
    await leagueInfo('premier-league');
    assert.equal(urls.filter((u) => u.includes('search_all_leagues')).length, first);
  });

  test('a league with no table still shows its fixtures', async () => {
    serve([{ idLeague: '5555', strLeague: 'Tanzanian Ligi Kuu Bara' }]);
    const table = await standings('tanzania-premier-league');
    assert.deepEqual(table.groups, []);
    const page = await leagueOverview('tanzania-premier-league');
    assert.equal(page.upcoming.length, 1);
    assert.equal(page.upcoming[0]!.home.name, 'Simba');
  });

  test('sponsor and local names are recognised among the country\'s own leagues, women\'s and friendly cups are not', async () => {
    serveClubs([
      { idLeague: '5550', strLeague: 'Tanzanian Women Premier League' },
      { idLeague: '5557', strLeague: 'Ligi Kuu Bara' },
      { idLeague: '5559', strLeague: 'Mapinduzi Cup' },
      { idLeague: '5558', strLeague: 'CRDB Bank Federation Cup' },
    ], {});
    assert.equal((await leagueInfo('tanzania-premier-league')).id, 5557);
    assert.equal((await leagueInfo('tanzania-fa-cup')).id, 5558);
    assert.equal((await leagueInfo('tff-championship')).id, null);
  });

  test('found through clubs searched by name when the country search has nothing', async () => {
    serveClubs([], {
      Simba: [
        { idTeam: '9001', strTeam: 'Simba', strCountry: 'Uganda', strSport: 'Soccer', idLeague: '9999', strLeague: 'Ugandan League' },
        { idTeam: '139753', strTeam: 'Simba SC', strCountry: 'Tanzania', strSport: 'Soccer', idLeague: '7001', strLeague: 'Mainland League', idLeague2: '7002', strLeague2: 'Tanzanian FA Cup' },
      ],
    });
    assert.equal((await leagueInfo('tanzania-premier-league')).id, 7001);
    assert.equal((await leagueInfo('tanzania-fa-cup')).id, 7002);
    assert.ok(urls.some((u) => u.includes('searchteams.php?t=Simba')));
  });

  test('TheSportsDB\'s "_No League" bucket is never taken for a league', async () => {
    serveClubs([], {
      'Young Africans': [{ idTeam: '139754', strTeam: 'Young Africans', strCountry: 'Tanzania', strSport: 'Soccer', idLeague: '4834', strLeague: '_No League Soccer', idLeague2: '4720', strLeague2: 'CAF Champions League' }],
    });
    assert.equal((await leagueInfo('tanzania-premier-league')).id, null);
  });
});
