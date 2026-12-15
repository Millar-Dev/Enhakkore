import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { fixturesOn, setSportsFetch, sportGamesOn } from '../src/services/liveSports';

/**
 * API-Football's day lists stay as fresh as the day needs. They are asked for East Africa days
 * (timezone=Africa/Dar_es_Salaam), so "today" is the East Africa date: today's scores are at most
 * 20 seconds old (15 for other sports), yesterday's list stays live until 03:00 while its late
 * kick-offs can still be playing, an earlier day is kept for an hour and a coming day for ten
 * minutes. An expired list is fetched again before answering (an older copy is shown only when
 * the provider cannot answer), so these freshness times are how old the answers can be.
 * The rules are checked at fixed instants rather than at whatever hour the test runs.
 */
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let version = 1;
let asked: string[] = [];
const realNow = Date.now;
let offset = 0;
/** A fixed instant to run at instead of the real clock (null: the real clock). */
let pinned: number | null = null;

const INSTANTS = [
  { at: '2026-12-14T12:00:00Z', today: '2026-12-14', beforeThree: false }, // 15:00 EAT: UTC and East Africa agree on the date
  { at: '2026-12-14T21:57:00Z', today: '2026-12-15', beforeThree: true }, // 00:57 EAT: the UTC date is still the day before
  { at: '2026-12-14T23:59:00Z', today: '2026-12-15', beforeThree: true }, // 02:59 EAT: midnight UTC passes during the test
  { at: '2026-12-15T00:00:30Z', today: '2026-12-15', beforeThree: false }, // 03:00:30 EAT: just past the cut-off, yesterday is a past day
];

const fixture = (date: string) => ({ fixture: { id: 7001, date: `${date}T22:00:00+03:00`, status: { short: 'NS', long: 'Not Started', elapsed: null } }, league: { id: 39, name: 'Premier League', logo: '' }, teams: { home: { id: 1, name: `Home v${version}`, logo: '', winner: null }, away: { id: 2, name: 'Away', logo: '', winner: null } }, goals: { home: null, away: null } });
const game = (date: string) => ({ id: 8001, date: `${date}T22:00:00+03:00`, status: { short: 'NS', long: 'Not Started' }, league: { id: 12, name: 'NBA', logo: '' }, teams: { home: { id: 1, name: `Home v${version}`, logo: '' }, away: { id: 2, name: 'Away', logo: '' } }, scores: { home: null, away: null } });

const SPORTS_ENV = ['API_FOOTBALL_KEY', 'SPORTS_PROVIDER'] as const;
const savedEnv = Object.fromEntries(SPORTS_ENV.map((name) => [name, process.env[name]]));
before(() => {
  process.env.API_FOOTBALL_KEY = 'test-key';
  process.env.SPORTS_PROVIDER = 'api-football'; // API-Football even where a TheSportsDB key is set
  Date.now = () => (pinned ?? realNow()) + offset;
});
afterEach(() => {
  offset = 0;
  pinned = null;
  asked = [];
});
after(() => {
  Date.now = realNow;
  setSportsFetch(null);
  for (const name of SPORTS_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
});

function useFeed() {
  setSportsFetch(async (url) => {
    const u = new URL(String(url));
    const date = u.searchParams.get('date');
    if (u.pathname === '/fixtures' && date) {
      asked.push(`football ${date}`);
      return json({ response: [fixture(date)] });
    }
    if (u.host.startsWith('v1.basketball') && u.pathname === '/games' && date) {
      asked.push(`basketball ${date}`);
      return json({ response: [game(date)] });
    }
    return json({ errors: { plan: 'Not part of this test.' }, response: [] });
  });
}
const football = async (day: string) => (await fixturesOn(day))[0]?.home.name;
const basketball = async (day: string) => (await sportGamesOn('basketball', day, { all: true }))[0]?.home.name;

describe('API-Football day lists stay as fresh as the day needs', () => {
  for (const { at, today } of INSTANTS) {
    test(`today's scores are never more than 20 seconds old, other sports' 15 (${at})`, async () => {
      pinned = Date.parse(at);
      version = 1;
      useFeed();
      assert.equal(await football(today), 'Home v1');
      assert.equal(await basketball(today), 'Home v1');
      version = 2;
      offset = 10_000; // within the live freshness: from memory, no request
      assert.equal(await football(today), 'Home v1');
      assert.equal(await basketball(today), 'Home v1');
      assert.deepEqual(asked, [`football ${today}`, `basketball ${today}`]);
      offset = 60_000; // a minute on: today's lists are fetched again before answering
      assert.equal(await football(today), 'Home v2', `football on ${today}, a minute later`);
      assert.equal(await basketball(today), 'Home v2', `basketball on ${today}, a minute later`);
    });
  }

  for (const { at, today, beforeThree } of INSTANTS) {
    test(`yesterday's list stays live until 03:00, while late kick-offs can still be playing, then is kept for an hour (${at})`, async () => {
      pinned = Date.parse(at);
      const yesterday = shift(today, -1);
      version = 1;
      useFeed();
      assert.equal(await football(yesterday), 'Home v1');
      version = 2;
      offset = 60_000;
      assert.equal(await football(yesterday), beforeThree ? 'Home v2' : 'Home v1', beforeThree ? 'before 03:00 EAT: live' : 'after 03:00 EAT: a past day');
      offset = 2 * 3600_000;
      assert.equal(await football(yesterday), 'Home v2', 'two hours on: fetched again');
    });
  }

  for (const { at, today } of INSTANTS) {
    test(`an earlier day is kept for an hour and a coming day for ten minutes (${at})`, async () => {
      pinned = Date.parse(at);
      const [earlier, coming] = [shift(today, -2), shift(today, 1)];
      version = 1;
      useFeed();
      assert.equal(await football(earlier), 'Home v1');
      assert.equal(await football(coming), 'Home v1');
      version = 2;
      offset = 5 * 60_000;
      assert.equal(await football(earlier), 'Home v1');
      assert.equal(await football(coming), 'Home v1');
      offset = 11 * 60_000;
      assert.equal(await football(earlier), 'Home v1', 'an earlier day: still within the hour');
      assert.equal(await football(coming), 'Home v2', 'a coming day: fetched again after ten minutes');
      offset = 61 * 60_000;
      assert.equal(await football(earlier), 'Home v2', 'an earlier day: fetched again after an hour');
    });
  }

  test('a coming day kept for ten minutes before midnight is fetched again once midnight East Africa time makes it today', async () => {
    pinned = Date.parse('2026-12-14T20:56:00Z'); // 23:56 EAT on 14 December
    version = 1;
    useFeed();
    assert.equal(await football('2026-12-15'), 'Home v1', 'tomorrow, kept for ten minutes');
    version = 2;
    offset = 4.5 * 60_000; // 00:00:30 EAT on 15 December: the same list is now today's
    assert.equal(await football('2026-12-15'), 'Home v2', "today's scores: live freshness, not the ten minutes it was kept with");
    assert.deepEqual(asked, ['football 2026-12-15', 'football 2026-12-15']);
  });
});
