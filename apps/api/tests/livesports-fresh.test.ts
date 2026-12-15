import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { dayStartIn, nextDayStartIn, utcDaysOverlapping, wallClockToUtc, zonedDate } from '@enhakkore/shared';
import { fixturesOn, setSportsFetch, sportGamesOn } from '../src/services/liveSports';

/**
 * API-Football's day lists are asked for and cached per UTC day (timezone=UTC), the provider's
 * own day: today's UTC scores are at most 20 seconds old (15 for other sports), yesterday's UTC
 * list stays live until 03:00 UTC while its late kick-offs can still be playing, an earlier day
 * is kept for an hour and a coming day for ten minutes. An expired list is fetched again before
 * answering (an older copy is shown only when the provider cannot answer).
 * A member's local day is composed from the overlapping UTC days; the freshness tests read
 * UTC days (zone UTC) so each local day is exactly one list. The rules are checked at fixed
 * instants rather than at whatever hour the test runs.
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
  { at: '2026-12-14T12:00:00Z', today: '2026-12-14', beforeThree: false }, // midday UTC
  { at: '2026-12-14T23:59:00Z', today: '2026-12-14', beforeThree: false }, // a minute before UTC midnight (midnight passes during the test)
  { at: '2026-12-15T00:00:30Z', today: '2026-12-15', beforeThree: true }, // just after UTC midnight: yesterday's late matches still on
  { at: '2026-12-15T02:57:00Z', today: '2026-12-15', beforeThree: true }, // just before the 03:00 UTC cut-off
  { at: '2026-12-15T03:00:30Z', today: '2026-12-15', beforeThree: false }, // just past the cut-off, yesterday is a past day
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
const football = async (day: string) => (await fixturesOn(day, undefined, false, 'UTC'))[0]?.home.name;
const basketball = async (day: string) => (await sportGamesOn('basketball', day, { all: true, zone: 'UTC' }))[0]?.home.name;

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
    test(`yesterday's UTC list stays live until 03:00 UTC, while late kick-offs can still be playing, then is kept for an hour (${at})`, async () => {
      pinned = Date.parse(at);
      const yesterday = shift(today, -1);
      version = 1;
      useFeed();
      assert.equal(await football(yesterday), 'Home v1');
      version = 2;
      offset = 60_000;
      assert.equal(await football(yesterday), beforeThree ? 'Home v2' : 'Home v1', beforeThree ? 'before 03:00 UTC: live' : 'after 03:00 UTC: a past day');
      offset = 2 * 3600_000;
      assert.equal(await football(yesterday), 'Home v2', 'two hours on: fetched again');
    });
  }

  // (Not from 23:59 UTC: within the test's ten minutes the coming day becomes today.)
  for (const { at, today } of INSTANTS.filter((i) => !i.at.endsWith('T23:59:00Z'))) {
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

  test('a coming day kept for ten minutes before midnight is fetched again once midnight UTC makes it today', async () => {
    pinned = Date.parse('2026-12-14T23:56:00Z');
    version = 1;
    useFeed();
    assert.equal(await football('2026-12-15'), 'Home v1', 'tomorrow (UTC), kept for ten minutes');
    version = 2;
    offset = 4.5 * 60_000; // 00:00:30 UTC on 15 December: the same list is now today's
    assert.equal(await football('2026-12-15'), 'Home v2', "today's scores: live freshness, not the ten minutes it was kept with");
    assert.deepEqual(asked, ['football 2026-12-15', 'football 2026-12-15']);
  });
});

/* ------------------------- member days from UTC-day lists ------------------------- */

const ZONES = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'];

describe('a member day is composed from the overlapping UTC days, in every zone', () => {
  /** One fixture per UTC hour, so every local-day boundary falls between two of them. */
  function hourlyFeed(log: string[]) {
    setSportsFetch(async (url) => {
      const u = new URL(String(url));
      const date = u.searchParams.get('date');
      if (u.pathname === '/fixtures' && date) {
        log.push(`${date} tz=${u.searchParams.get('timezone')}`);
        // The provider answers in the zone asked for; with UTC it writes +00:00 offsets.
        const response = Array.from({ length: 24 }, (_, h) => ({ fixture: { id: Number(date.replace(/-/g, '')) * 100 + h, date: `${date}T${String(h).padStart(2, '0')}:00:00+00:00`, status: { short: 'NS', long: 'Not Started', elapsed: null } }, league: { id: 39, name: 'Premier League', logo: '' }, teams: { home: { id: 1, name: 'Home', logo: '', winner: null }, away: { id: 2, name: 'Away', logo: '', winner: null } }, goals: { home: null, away: null } }));
        return json({ response });
      }
      return json({ errors: { plan: 'Not part of this test.' }, response: [] });
    });
  }

  for (const zone of ZONES) {
    for (const day of ['2026-12-15', '2027-03-14', '2027-03-28', '2027-04-04', '2027-10-03']) {
      test(`${zone} ${day}: exactly the local day's kick-offs, asked for in UTC, returned as ISO UTC and in order`, async () => {
        pinned = Date.parse('2026-12-15T12:00:00Z');
        const log: string[] = [];
        hourlyFeed(log);
        const items = await fixturesOn(day, undefined, false, zone);
        const [start, end] = [dayStartIn(day, zone).getTime(), nextDayStartIn(day, zone).getTime()];
        assert.equal(items.length, Math.round((end - start) / 3600_000), 'one fixture per local hour (23 or 25 on a DST day)');
        for (const f of items) {
          assert.match(f.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/, 'ISO 8601 UTC');
          assert.equal(zonedDate(f.date, zone), day);
        }
        assert.deepEqual(items.map((f) => f.date), [...items.map((f) => f.date)].sort((a, b) => Date.parse(a) - Date.parse(b)));
        assert.equal(items[0]!.date, new Date(start).toISOString(), 'local midnight is the first kick-off');
        assert.deepEqual(log, utcDaysOverlapping(day, zone).map((d) => `${d} tz=UTC`), 'only the overlapping UTC days, asked in UTC');
      });
    }
  }

  test('five zones reading the same day share the cached UTC lists: provider requests do not grow per zone', async () => {
    pinned = Date.parse('2026-12-15T12:00:00Z');
    const log: string[] = [];
    hourlyFeed(log);
    for (const zone of ZONES) await fixturesOn('2026-12-15', undefined, false, zone);
    for (const zone of ZONES) await fixturesOn('2026-12-15', undefined, false, zone);
    assert.deepEqual(log.sort(), ['2026-12-14 tz=UTC', '2026-12-15 tz=UTC', '2026-12-16 tz=UTC'], 'three UTC days in all, each asked for once');
  });

  test('a kick-off at exactly UTC midnight belongs to the local day it falls on', async () => {
    pinned = Date.parse('2026-12-15T12:00:00Z');
    hourlyFeed([]);
    const midnight = '2026-12-15T00:00:00.000Z';
    const has = async (day: string, zone: string) => (await fixturesOn(day, undefined, false, zone)).some((f) => f.date === midnight);
    assert.equal(await has('2026-12-15', 'Europe/London'), true);
    assert.equal(await has('2026-12-15', 'Africa/Dar_es_Salaam'), true); // 03:00 EAT on the 15th
    assert.equal(await has('2026-12-15', 'Asia/Tokyo'), true); // 09:00 JST
    assert.equal(await has('2026-12-14', 'America/New_York'), true); // 19:00 EST on the 14th
    assert.equal(await has('2026-12-15', 'America/New_York'), false);
    assert.equal(wallClockToUtc('2026-12-15T11:00', 'Australia/Sydney')!.toISOString(), midnight);
    assert.equal(await has('2026-12-15', 'Australia/Sydney'), true);
  });
});
