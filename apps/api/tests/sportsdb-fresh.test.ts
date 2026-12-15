import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { fixturesOn, setSportsDbFetch, staleLimitSeconds, warmFixtureDays } from '../src/services/sportsDb';

/**
 * Sports answers stay quick: an expired day list is answered at once and
 * refreshed in the background, live data is never shown more than two minutes
 * old, callers asking together share one request, and the days Teams & Clubs
 * offers are kept loaded.
 */
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const utcToday = new Date().toISOString().slice(0, 10);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pastDay = shift(utcToday, -10);

let version = 1;
let dayCalls: string[] = [];
let waiting: (() => void)[] = [];
const realNow = Date.now;
let offset = 0;
/** A fixed instant to run at instead of the real clock (null: the real clock). */
let pinned: number | null = null;

/**
 * "Today" is the East Africa day the pages show (UTC+3), so the day rules are
 * checked at fixed instants rather than at whatever hour the test runs.
 */
const INSTANTS = [
  { at: '2026-12-14T12:00:00Z', today: '2026-12-14' }, // 15:00 EAT: UTC and East Africa agree on the date
  { at: '2026-12-14T21:57:00Z', today: '2026-12-15' }, // 00:57 EAT: the UTC date is still the day before
  { at: '2026-12-14T23:59:00Z', today: '2026-12-15' }, // 02:59 EAT: midnight UTC passes during the test
];

function event(day: string) {
  return { idEvent: '9001', idLeague: '4328', strLeague: 'English Premier League', idHomeTeam: '1', idAwayTeam: '2', strHomeTeam: `Home v${version}`, strAwayTeam: 'Away', intHomeScore: '1', intAwayScore: '0', strTimestamp: `${day}T12:00:00`, strStatus: 'FT' };
}

before(() => {
  process.env.THESPORTSDB_KEY = 'sdbkey';
  Date.now = () => (pinned ?? realNow()) + offset;
});
afterEach(() => {
  offset = 0;
  pinned = null;
  dayCalls = [];
  waiting = [];
});
after(() => {
  Date.now = realNow;
  delete process.env.THESPORTSDB_KEY;
  setSportsDbFetch(null);
});

function useFeed({ slow = false } = {}) {
  setSportsDbFetch(async (url) => {
    const u = String(url);
    if (u.includes('all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }] });
    if (u.includes('eventsday.php')) {
      const day = /d=(\d{4}-\d{2}-\d{2})/.exec(u)![1]!;
      dayCalls.push(day);
      if (slow) await new Promise<void>((resolve) => waiting.push(resolve));
      return json({ events: [event(day)] });
    }
    return json({});
  });
}
const homeName = async (day: string) => (await fixturesOn(day))[0]?.home.name;
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('sports answers stay quick', () => {
  test('how long an expired answer may still be shown', () => {
    assert.equal(staleLimitSeconds(3600), 86_400);
    assert.equal(staleLimitSeconds(600), 14_400);
    assert.equal(staleLimitSeconds(30), 120);
    assert.equal(staleLimitSeconds(15), 120);
  });

  test('an expired past day is answered at once and refreshed in the background', async () => {
    version = 1;
    useFeed();
    assert.equal(await homeName(pastDay), 'Home v1');
    const first = dayCalls.length;
    // Within the hour: from memory, no request.
    offset = 30 * 60_000;
    assert.equal(await homeName(pastDay), 'Home v1');
    assert.equal(dayCalls.length, first);
    // Two hours on: the saved day comes back at once, a fresh copy is fetched behind it.
    version = 2;
    offset = 2 * 3600_000;
    assert.equal(await homeName(pastDay), 'Home v1');
    await settle();
    assert.ok(dayCalls.length > first, 'refreshed in the background');
    assert.equal(await homeName(pastDay), 'Home v2');
  });

  for (const { at, today } of INSTANTS) {
    test(`today is never shown more than two minutes old: after that the request waits for fresh scores (${at})`, async () => {
      pinned = Date.parse(at);
      version = 1;
      useFeed();
      assert.equal(await homeName(today), 'Home v1');
      version = 2;
      offset = 60_000; // expired (30 s) but within two minutes: saved copy, refresh behind it
      assert.equal(await homeName(today), 'Home v1');
      await settle();
      version = 3;
      offset = 10 * 60_000; // long expired: wait for the service
      assert.equal(await homeName(today), 'Home v3');
    });
  }

  test('a coming day kept for ten minutes before midnight is refreshed once midnight East Africa time makes it today', async () => {
    pinned = Date.parse('2026-12-14T20:56:00Z'); // 23:56 EAT on 14 December
    version = 1;
    useFeed();
    // East Africa's 15 December: the UTC lists of the 14th (live, today's evening) and the 15th (a coming day).
    assert.equal(await homeName('2026-12-15'), 'Home v1');
    const first = dayCalls.filter((d) => d === '2026-12-15').length;
    version = 2;
    offset = 4.5 * 60_000; // 00:00:30 EAT on 15 December: the UTC list of the 15th now holds today's scores
    assert.equal(await homeName('2026-12-15'), 'Home v1', 'the saved copy comes back at once');
    await settle();
    assert.ok(dayCalls.filter((d) => d === '2026-12-15').length > first, 'and is refreshed behind it, not kept for its ten minutes');
    assert.equal(await homeName('2026-12-15'), 'Home v2');
  });

  test('callers asking for the same day together share one request', async () => {
    version = 1;
    useFeed({ slow: true });
    const day = shift(utcToday, -20);
    const both = Promise.all([homeName(day), homeName(day)]);
    await settle();
    const asked = dayCalls.filter((d) => d === day).length;
    assert.equal(asked, 1);
    while (waiting.length) {
      for (const r of waiting.splice(0)) r();
      await settle();
    }
    assert.deepEqual(await both, ['Home v1', 'Home v1']);
  });

  for (const { at, today } of INSTANTS) {
    test(`the offered days are kept loaded: eight days, and nothing again while fresh (${at})`, async () => {
      pinned = Date.parse(at);
      useFeed();
      await warmFixtureDays();
      // The days offered are East Africa days, three back to three ahead of today: TheSportsDB's UTC
      // lists from the evening before the first. This expected the UTC date, which is a day behind
      // between 00:00 and 03:00 EAT, when the last offered day was left unloaded.
      const expected = Array.from({ length: 8 }, (_, i) => shift(today, i - 4));
      assert.deepEqual([...new Set(dayCalls)].sort(), expected);
      const before = dayCalls.length;
      offset = 20_000;
      await warmFixtureDays();
      assert.equal(dayCalls.length, before, 'fresh days are not asked for again');
    });
  }
});
