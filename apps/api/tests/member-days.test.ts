import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { addLocalDays, dayStartIn, isOnLocalDay, nextDayStartIn, utcDaysOverlapping, wallClockToUtc, zonedDate } from '@enhakkore/shared';
import { setSportsFetch } from '../src/services/liveSports';
import { setSportsDbFetch } from '../src/services/sportsDb';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Member days (replaces the East-Africa-only tests of eat-days.test.ts).
 *
 * A picked day (YYYY-MM-DD) and "today" are the MEMBER's local days: saved zone → X-Time-Zone
 * header → Africa/Dar_es_Salaam. Each day is the half-open range [local 00:00, next local 00:00),
 * 23 or 25 hours on a daylight-saving day. Checked in the five zones members use most, on a
 * coming DST day where the zone has one, with items at local midnight, 01:30, 23:30, 23:59:59.5,
 * the next local midnight and UTC midnight. Responses that depend on the zone send
 * Vary: X-Time-Zone. Without a header the old Tanzanian behaviour is unchanged.
 *
 * Sports providers are still asked per UTC day; a member's day is built from the overlapping UTC
 * days, so five zones never multiply provider requests.
 */
const ZONES = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'] as const;
type Zone = (typeof ZONES)[number];

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const get = (path: string, zone?: string) => api.request('GET', path, zone ? { headers: { 'X-Time-Zone': zone } } : {});
const sorted = (list: string[]) => [...list].sort();
const local = (zone: string, day: string, time: string) => {
  const [hms, ms = '0'] = time.split('.');
  return new Date(wallClockToUtc(`${day}T${hms}`, zone)!.getTime() + Number(ms.padEnd(3, '0')));
};
const daysFrom = (first: string, count: number) => Array.from({ length: count }, (_, i) => addLocalDays(first, i));

/** The picked day per zone: the next daylight-saving day where the zone has one, else three days ahead. */
function pickDay(zone: string): string {
  const today = zonedDate(Date.now(), zone);
  for (let i = 3; i < 400; i++) {
    const d = addLocalDays(today, i);
    if (nextDayStartIn(d, zone).getTime() - dayStartIn(d, zone).getTime() !== 86_400_000) return d;
  }
  return addLocalDays(today, 3);
}

interface Plan { zone: Zone; token: string; day: string; dayBefore: string; dayAfter: string; items: { title: string; at: Date }[] }
const plans: Plan[] = ZONES.map((zone, i) => {
  const day = pickDay(zone);
  const token = `md${stamp}z${i}`;
  const dayAfter = addLocalDays(day, 1);
  const items = [
    { title: `00:00 ${token}`, at: local(zone, day, '00:00:00') },
    { title: `01:30 ${token}`, at: local(zone, day, '01:30:00') },
    { title: `23:30 ${token}`, at: local(zone, day, '23:30:00') },
    { title: `23:59:59.5 ${token}`, at: local(zone, day, '23:59:59.500') },
    { title: `next 00:00 ${token}`, at: local(zone, dayAfter, '00:00:00') },
    { title: `UTC midnight ${token}`, at: new Date(`${day}T00:00:00Z`) },
    { title: `UTC midnight after ${token}`, at: new Date(`${dayAfter}T00:00:00Z`) },
  ];
  return { zone, token, day, dayBefore: addLocalDays(day, -1), dayAfter, items };
});
/** What a picked range [from, to] should list for a plan, worked out from the instants. */
const expected = (p: Plan, from: string, to: string) => sorted(p.items.filter((it) => it.at >= dayStartIn(from, p.zone) && it.at < nextDayStartIn(to, p.zone)).map((it) => it.title));

const realNow = Date.now;
let pinned: { at: number; since: number } | null = null;
const pinTo = (iso: string) => { pinned = { at: Date.parse(iso), since: realNow() }; };

const SPORTS_ENV = ['API_FOOTBALL_KEY', 'THESPORTSDB_KEY', 'SPORTS_PROVIDER'] as const;
const savedEnv = Object.fromEntries(SPORTS_ENV.map((name) => [name, process.env[name]]));
function useProvider(provider: 'none' | 'api-football' | 'thesportsdb') {
  for (const name of SPORTS_ENV) delete process.env[name];
  if (provider === 'api-football') Object.assign(process.env, { API_FOOTBALL_KEY: 'test-key', SPORTS_PROVIDER: 'api-football' });
  if (provider === 'thesportsdb') process.env.THESPORTSDB_KEY = 'sdbkey';
}

/** Instants per zone for "today": local midday, 00:57 local, 23:59 local, and just after UTC midnight. */
const instantsFor = (zone: string) => {
  const base = addLocalDays(zonedDate(realNow(), zone), 10);
  return [
    local(zone, base, '12:00:00').toISOString(),
    local(zone, base, '00:57:00').toISOString(),
    local(zone, base, '23:59:00').toISOString(),
    `${base}T00:00:30.000Z`,
  ];
};
const leagueOf = (zone: string, at: string) => `md-${stamp}-${ZONES.indexOf(zone as Zone)}-${Date.parse(at).toString(36)}`;
const edgesFor = (zone: string, today: string) => ({
  weekAgoStart: local(zone, addLocalDays(today, -7), '00:00:00'),
  yesterdayLate: local(zone, addLocalDays(today, -1), '23:30:00'),
  todayStart: local(zone, today, '00:00:00'),
  todayLate: local(zone, today, '23:30:00'),
  tomorrowStart: local(zone, addLocalDays(today, 1), '00:00:00'),
  tomorrowEarly: local(zone, addLocalDays(today, 1), '01:30:00'),
});

before(async () => {
  Date.now = () => (pinned ? pinned.at + (realNow() - pinned.since) : realNow());
  useProvider('none');
  api = await startApi();
  let n = 0;
  for (const p of plans) {
    for (const it of p.items) {
      const slug = `md-${stamp}-${++n}`;
      await prisma.activity.create({ data: { slug: `${slug}-a`, title: it.title, description: 'A member-day check.', organiserName: 'Day Host', status: 'PUBLISHED', startsAt: it.at } });
      await prisma.event.create({ data: { slug: `${slug}-e`, title: it.title, description: 'A member-day check.', status: 'PUBLISHED', startsAt: it.at } });
      await prisma.tournament.create({ data: { slug: `${slug}-t`, title: it.title, status: 'REGISTRATION_OPEN', startsAt: it.at } });
    }
  }
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin }, select: { id: true } });
  for (const zone of ZONES) {
    for (const at of instantsFor(zone)) {
      const league = await prisma.sportsCompetition.create({ data: { slug: leagueOf(zone, at), name: `Day Cup ${stamp}`, kind: 'COMMUNITY', createdById: host.id } });
      const home = await prisma.sportsCompetitionTeam.create({ data: { competitionId: league.id, name: `Home ${stamp}` } });
      const away = await prisma.sportsCompetitionTeam.create({ data: { competitionId: league.id, name: `Away ${stamp}` } });
      for (const kickoffAt of Object.values(edgesFor(zone, zonedDate(at, zone)))) {
        for (const status of ['SCHEDULED', 'FINISHED'] as const) {
          await prisma.sportsCompetitionMatch.create({ data: { competitionId: league.id, homeTeamId: home.id, awayTeamId: away.id, kickoffAt, status, ...(status === 'FINISHED' ? { homeScore: 1, awayScore: 0 } : {}) } });
        }
      }
    }
  }
});
afterEach(() => {
  pinned = null;
});
after(async () => {
  Date.now = realNow;
  setSportsFetch(null);
  setSportsDbFetch(null);
  for (const name of SPORTS_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  await prisma.activity.deleteMany({ where: { slug: { startsWith: `md-${stamp}-` } } });
  await prisma.event.deleteMany({ where: { slug: { startsWith: `md-${stamp}-` } } });
  await prisma.tournament.deleteMany({ where: { slug: { startsWith: `md-${stamp}-` } } });
  await prisma.sportsCompetition.deleteMany({ where: { slug: { startsWith: `md-${stamp}-` } } });
  await api.close();
});

describe('a picked day is the member\'s whole local day, in every zone', () => {
  for (const p of plans) {
    test(`${p.zone} ${p.day}: Explore activities and events, Search and Discover`, async () => {
      const pages: Array<[string, (from: string, to: string) => Promise<string[]>]> = [
        ['activities', async (from, to) => sorted((await get(`/public/activities?q=${p.token}&pageSize=60&from=${from}&to=${to}`, p.zone)).body.items.map((a: { title: string }) => a.title))],
        ['events', async (from, to) => sorted((await get(`/public/events?q=${p.token}&pageSize=60&from=${from}&to=${to}`, p.zone)).body.items.map((a: { title: string }) => a.title))],
        ['search', async (from, to) => sorted([...new Set<string>((await get(`/public/search?q=${p.token}&from=${from}&to=${to}`, p.zone)).body.results.filter((r: { type: string }) => r.type === 'activity').map((r: { title: string }) => r.title))])],
        ['discover', async (from, to) => sorted([...new Set<string>((await get(`/public/experiences-discover?q=${p.token}&from=${from}&to=${to}`, p.zone)).body.items.filter((c: { kind: string }) => c.kind === 'Activity').map((c: { title: string }) => c.title))])],
      ];
      for (const [name, titles] of pages) {
        for (const [from, to] of [[p.day, p.day], [p.dayBefore, p.dayBefore], [p.dayAfter, p.dayAfter], [p.dayBefore, p.day]] as const) {
          assert.deepEqual(await titles(from, to), expected(p, from, to), `${name} ${from}..${to} in ${p.zone}`);
        }
      }
      // The day itself: local midnight, 01:30, 23:30 and 23:59:59.5 are on it; the next local midnight is not.
      const onDay = expected(p, p.day, p.day);
      for (const t of ['00:00', '01:30', '23:30', '23:59:59.5']) assert.ok(onDay.includes(`${t} ${p.token}`), `${t} is on ${p.day}`);
      assert.ok(!onDay.includes(`next 00:00 ${p.token}`), 'the next local midnight is the next day');
    });
  }

  test('the response varies by zone, and without a header it is the Dar es Salaam day (unchanged behaviour)', async () => {
    const p = plans.find((x) => x.zone === 'America/New_York')!;
    const raw = await fetch(`${api.base}/public/activities?q=${p.token}&from=${p.day}&to=${p.day}`, { headers: { 'X-Time-Zone': p.zone } });
    assert.match(String(raw.headers.get('vary')), /x-time-zone/i);
    const none = await get(`/public/activities?q=${p.token}&pageSize=60&from=${p.day}&to=${p.day}`);
    const dar = await get(`/public/activities?q=${p.token}&pageSize=60&from=${p.day}&to=${p.day}`, 'Africa/Dar_es_Salaam');
    assert.deepEqual(sorted(none.body.items.map((a: { title: string }) => a.title)), sorted(dar.body.items.map((a: { title: string }) => a.title)));
    assert.deepEqual(sorted(none.body.items.map((a: { title: string }) => a.title)), sorted(p.items.filter((it) => isOnLocalDay(it.at, p.day, 'Africa/Dar_es_Salaam')).map((it) => it.title)));
  });

  test('an impossible date is a 422 field error, never rolled over', async () => {
    for (const path of ['/public/activities?from=2026-02-31', '/public/events?to=2026-13-01', '/public/experiences-discover?from=2026-02-30', '/public/sports/fixtures?date=2026-02-31']) {
      const r = await get(path, 'Europe/London');
      assert.equal(r.status, 422, path);
      assert.equal(r.body.error.code, 'validation_error', path);
    }
  });
});

describe('the sports schedule counts the member\'s days', () => {
  const RANGES = (today: string) => ({
    'range=today': [today],
    'range=week': daysFrom(today, 7),
    'range=next': daysFrom(addLocalDays(today, 7), 7),
    'range=last': daysFrom(addLocalDays(today, -7), 7),
    'mode=results': daysFrom(addLocalDays(today, -7), 8),
  });

  for (const zone of ZONES) {
    for (const at of instantsFor(zone)) {
      test(`${zone} local matches at ${at}: today, the coming week, the last week and results`, async () => {
        useProvider('none');
        pinTo(at);
        const today = zonedDate(at, zone);
        const e = edgesFor(zone, today);
        const listed = async (query: string, finished = false) => {
          const r = await get(`/public/sports/schedule?${query}&league=local:${leagueOf(zone, at)}`, zone);
          assert.equal(r.body.timeZone, zone);
          const got = new Set(r.body.items.filter((f: { finished: boolean }) => f.finished === finished).map((f: { date: string }) => f.date));
          return Object.entries(e).filter(([, d]) => got.has(d.toISOString())).map(([k]) => k);
        };
        assert.deepEqual(await listed('mode=fixtures&range=today'), ['todayStart', 'todayLate'], `today is ${today} in ${zone}`);
        assert.deepEqual(await listed('mode=fixtures&range=week'), ['todayStart', 'todayLate', 'tomorrowStart', 'tomorrowEarly']);
        assert.deepEqual(await listed('mode=fixtures&range=last'), ['weekAgoStart', 'yesterdayLate']);
        assert.deepEqual(await listed('mode=results', true), ['weekAgoStart', 'yesterdayLate', 'todayStart', 'todayLate']);
      });
    }
  }

  /** Provider rows at 00:00, 06:00, 12:00 and 18:00 UTC of each UTC day: every local day holds some. */
  const HOURS = ['00', '06', '12', '18'];

  for (const zone of ZONES) {
    const at = instantsFor(zone)[2]!; // 23:59 local
    test(`${zone}: API-Football is asked for UTC days only, and the member's days are shown (${at})`, async () => {
      useProvider('api-football');
      pinTo(at);
      const today = zonedDate(at, zone);
      for (const [query, want] of Object.entries(RANGES(today))) {
        const asked: string[] = [];
        setSportsFetch(async (url) => {
          const u = new URL(String(url));
          const date = u.searchParams.get('date');
          if (u.pathname !== '/fixtures' || !date) return json({ errors: { plan: 'Not part of this test.' }, response: [] });
          assert.equal(u.searchParams.get('timezone'), 'UTC');
          asked.push(date);
          const response = HOURS.flatMap((h, i) => (['NS', 'FT'] as const).map((short) => ({ fixture: { id: Number(date.replace(/-/g, '')) * 100 + i * 10 + (short === 'FT' ? 1 : 0), date: `${date}T${h}:00:00+00:00`, status: { short, long: short, elapsed: short === 'FT' ? 90 : null } }, league: { id: 39, name: 'Premier League', logo: '' }, teams: { home: { id: 33, name: 'Home', logo: '', winner: null }, away: { id: 40, name: 'Away', logo: '', winner: null } }, goals: short === 'FT' ? { home: 1, away: 0 } : { home: null, away: null } })));
          return json({ response });
        });
        const r = await get(`/public/sports/schedule?${query}`, zone);
        const utcWanted = sorted([...new Set(want.flatMap((d) => utcDaysOverlapping(d, zone)))]);
        assert.deepEqual(sorted([...new Set(asked)]), utcWanted, `${query}: the UTC days asked for`);
        assert.equal(asked.length, utcWanted.length, `${query}: each UTC day asked for once`);
        const items = r.body.items.filter((f: { source: string }) => f.source === 'PROVIDER') as { date: string }[];
        assert.deepEqual(sorted([...new Set(items.map((f) => zonedDate(f.date, zone)))]), want, `${query}: the member's days shown`);
        for (const f of items) assert.match(f.date, /Z$/, 'ISO UTC');
        const times = items.map((f) => Date.parse(f.date));
        assert.deepEqual(times, query === 'mode=results' ? [...times].sort((a, b) => b - a) : [...times].sort((a, b) => a - b), 'sorted by instant');
      }
    });
  }

  for (const zone of ZONES) {
    const at = instantsFor(zone)[3]!; // just after UTC midnight
    test(`${zone}: TheSportsDB UTC lists make the member's days (${at})`, async () => {
      useProvider('thesportsdb');
      pinTo(at);
      const today = zonedDate(at, zone);
      for (const [query, want] of Object.entries(RANGES(today))) {
        const asked: string[] = [];
        setSportsDbFetch(async (url) => {
          const u = String(url);
          if (u.includes('all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }] });
          const utcDay = /eventsday\.php\?d=(\d{4}-\d{2}-\d{2})/.exec(u)?.[1];
          if (!utcDay) return json({});
          asked.push(utcDay);
          return json({ events: HOURS.flatMap((h) => (['NS', 'FT'] as const).map((status) => ({ idEvent: `${utcDay.replace(/-/g, '')}${h}${status === 'FT' ? 1 : 0}`, idLeague: '4328', strLeague: 'English Premier League', idHomeTeam: '1', idAwayTeam: '2', strHomeTeam: 'Home', strAwayTeam: 'Away', intHomeScore: status === 'FT' ? '1' : null, intAwayScore: status === 'FT' ? '0' : null, strTimestamp: `${utcDay}T${h}:00:00`, strStatus: status }))) });
        });
        const r = await get(`/public/sports/schedule?${query}`, zone);
        assert.deepEqual(sorted([...new Set(asked)]), sorted([...new Set(want.flatMap((d) => utcDaysOverlapping(d, zone)))]), `${query}: the UTC lists asked for`);
        const items = r.body.items.filter((f: { source: string }) => f.source === 'PROVIDER') as { date: string }[];
        assert.deepEqual(sorted([...new Set(items.map((f) => zonedDate(f.date, zone)))]), want, `${query}: the member's days shown`);
      }
    });
  }

  test('five zones asking for today share the same UTC lists: provider requests do not grow per zone', async () => {
    useProvider('api-football');
    pinTo('2026-12-20T12:00:00Z');
    const asked: string[] = [];
    setSportsFetch(async (url) => {
      const u = new URL(String(url));
      const date = u.searchParams.get('date');
      if (u.pathname === '/fixtures' && date) { asked.push(date); return json({ response: [] }); }
      return json({ errors: { plan: 'Not part of this test.' }, response: [] });
    });
    for (const zone of ZONES) await get('/public/sports/schedule?range=today', zone);
    for (const zone of ZONES) await get('/public/sports/fixtures', zone);
    assert.deepEqual(sorted(asked), ['2026-12-19', '2026-12-20', '2026-12-21'], 'three UTC days, each fetched once, for ten member requests in five zones');
  });
});
