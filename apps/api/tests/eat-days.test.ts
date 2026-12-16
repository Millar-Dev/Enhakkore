import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { setSportsFetch } from '../src/services/liveSports';
import { setSportsDbFetch } from '../src/services/sportsDb';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Days are East Africa days (UTC+3, no daylight saving), the product's day.
 * - A picked day (YYYY-MM-DD) runs from 00:00 to 23:59:59.999 EAT on Explore's activities and
 *   events, search and Discover. The items sit at the edges of a day: 01:30 EAT is 22:30 UTC the
 *   day before and 23:30 EAT is 20:30 UTC, so a UTC reading fails whatever hour the test runs at.
 *   Items at exactly 00:00:00 EAT on the day and on the next day pin both ends of the range.
 * - The sports schedule's "today" is the East Africa date. It is checked at fixed instants by
 *   pinning Date.now, as tests/sportsdb-fresh.test.ts does: 21:57 and 23:59 UTC are 00:57 and
 *   02:59 EAT, when the UTC date is still the day before.
 */
let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const token = `eatday${stamp}`;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const get = (path: string) => api.request('GET', path);
/** The East Africa date at an instant. */
const eatDay = (ms: number) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const eat = (day: string, time: string) => new Date(`${day}T${time}+03:00`);
const daysFrom = (first: string, count: number) => Array.from({ length: count }, (_, i) => shift(first, i));
const sorted = (list: string[]) => [...list].sort();

/** The picked day: three East Africa days ahead, worked out once so passing midnight cannot move it. */
const day = eatDay(Date.now() + 3 * 86_400_000);
const [dayBefore, dayAfter] = [shift(day, -1), shift(day, 1)];
const TITLES = {
  run: { start: `Run 00:00 ${token}`, early: `Run 01:30 ${token}`, late: `Run 23:30 ${token}`, last: `Run 23:59:59 ${token}` },
  show: { start: `Show 00:00 ${token}`, early: `Show 01:30 ${token}`, late: `Show 23:30 ${token}`, last: `Show 23:59:59 ${token}` },
  cup: { start: `Cup 00:00 ${token}`, early: `Cup 01:30 ${token}`, late: `Cup 23:30 ${token}` },
};
/** At exactly 00:00:00 EAT on the next day: the first moment after the picked day. */
const NEXT = { run: `Run next 00:00 ${token}`, show: `Show next 00:00 ${token}`, cup: `Cup next 00:00 ${token}` };
const ALL_RUNS = sorted(Object.values(TITLES.run));
const ALL_SHOWS = sorted(Object.values(TITLES.show));
const EVERYTHING = sorted([...Object.values(TITLES.run), ...Object.values(TITLES.show), ...Object.values(TITLES.cup)]);
const ALL_NEXT = sorted(Object.values(NEXT));

const INSTANTS = [
  { at: '2026-12-14T12:00:00Z', today: '2026-12-14' }, // 15:00 EAT: UTC and East Africa agree on the date
  { at: '2026-12-14T21:57:00Z', today: '2026-12-15' }, // 00:57 EAT: the UTC date is still the day before
  { at: '2026-12-14T23:59:00Z', today: '2026-12-15' }, // 02:59 EAT: the UTC date is still the day before
];
/**
 * The local matches: 23:30 and 01:30 EAT around the days the instants make "today", and kick-offs
 * at exactly 00:00 EAT: the start of tomorrow (the first moment after today, inside the coming week)
 * and the start of the day a week ago (the first moment of the last week).
 */
const KICKOFFS = [
  '2026-12-07 00:00', '2026-12-08 00:00',
  '2026-12-13 23:30', '2026-12-14 01:30', '2026-12-14 23:30', '2026-12-15 00:00', '2026-12-15 01:30', '2026-12-15 23:30', '2026-12-16 00:00', '2026-12-16 01:30',
];
const labelOf = new Map<string, string>();
const leagueSlug = `eat-league-${stamp}`;

const realNow = Date.now;
/** A fixed instant to run at (null: the real clock). Time runs on from it, so requests behave as usual. */
let pinned: { at: number; since: number } | null = null;
const pinTo = (iso: string) => {
  pinned = { at: Date.parse(iso), since: realNow() };
};

/** Each test chooses its provider; whatever the environment had is put back at the end. */
const SPORTS_ENV = ['API_FOOTBALL_KEY', 'THESPORTSDB_KEY', 'SPORTS_PROVIDER'] as const;
const savedEnv = Object.fromEntries(SPORTS_ENV.map((name) => [name, process.env[name]]));
function useProvider(provider: 'none' | 'api-football' | 'thesportsdb') {
  for (const name of SPORTS_ENV) delete process.env[name];
  if (provider === 'api-football') Object.assign(process.env, { API_FOOTBALL_KEY: 'test-key', SPORTS_PROVIDER: 'api-football' });
  if (provider === 'thesportsdb') process.env.THESPORTSDB_KEY = 'sdbkey';
}

before(async () => {
  Date.now = () => (pinned ? pinned.at + (realNow() - pinned.since) : realNow());
  useProvider('none');
  api = await startApi();
  let n = 0;
  const activity = (title: string, startsAt: Date) => prisma.activity.create({ data: { slug: `eat-act-${stamp}-${++n}`, title, description: 'A picked-day check.', organiserName: 'Day Host', status: 'PUBLISHED', startsAt } });
  const event = (title: string, startsAt: Date) => prisma.event.create({ data: { slug: `eat-evt-${stamp}-${++n}`, title, description: 'A picked-day check.', status: 'PUBLISHED', startsAt } });
  const tournament = (title: string, startsAt: Date) => prisma.tournament.create({ data: { slug: `eat-cup-${stamp}-${++n}`, title, status: 'REGISTRATION_OPEN', startsAt } });
  await Promise.all([
    activity(TITLES.run.start, eat(day, '00:00:00')),
    activity(TITLES.run.early, eat(day, '01:30:00')),
    activity(TITLES.run.late, eat(day, '23:30:00')),
    activity(TITLES.run.last, eat(day, '23:59:59.500')),
    activity(NEXT.run, eat(dayAfter, '00:00:00')),
    event(TITLES.show.start, eat(day, '00:00:00')),
    event(TITLES.show.early, eat(day, '01:30:00')),
    event(TITLES.show.late, eat(day, '23:30:00')),
    event(TITLES.show.last, eat(day, '23:59:59.500')),
    event(NEXT.show, eat(dayAfter, '00:00:00')),
    tournament(TITLES.cup.start, eat(day, '00:00:00')),
    tournament(TITLES.cup.early, eat(day, '01:30:00')),
    tournament(TITLES.cup.late, eat(day, '23:30:00')),
    tournament(NEXT.cup, eat(dayAfter, '00:00:00')),
  ]);
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin }, select: { id: true } });
  const league = await prisma.sportsCompetition.create({ data: { slug: leagueSlug, name: `Day Cup ${stamp}`, kind: 'COMMUNITY', createdById: host.id } });
  const home = await prisma.sportsCompetitionTeam.create({ data: { competitionId: league.id, name: `Njiro ${stamp}` } });
  const away = await prisma.sportsCompetitionTeam.create({ data: { competitionId: league.id, name: `Kijenge ${stamp}` } });
  for (const kickoff of KICKOFFS) {
    const [date, time] = kickoff.split(' ') as [string, string];
    for (const status of ['SCHEDULED', 'FINISHED'] as const) {
      const m = await prisma.sportsCompetitionMatch.create({ data: { competitionId: league.id, homeTeamId: home.id, awayTeamId: away.id, kickoffAt: eat(date, `${time}:00`), status, ...(status === 'FINISHED' ? { homeScore: 1, awayScore: 0 } : {}) } });
      labelOf.set(m.id, `${kickoff}${status === 'FINISHED' ? ' FT' : ''}`);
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
  await prisma.activity.deleteMany({ where: { slug: { startsWith: `eat-act-${stamp}-` } } });
  await prisma.event.deleteMany({ where: { slug: { startsWith: `eat-evt-${stamp}-` } } });
  await prisma.tournament.deleteMany({ where: { slug: { startsWith: `eat-cup-${stamp}-` } } });
  await prisma.sportsCompetition.deleteMany({ where: { slug: leagueSlug } });
  await api.close();
});

describe('a picked day runs from 00:00 to 23:59:59.999 East Africa time', () => {
  test('Explore activities: GET /public/activities?from=&to=', async () => {
    const titles = async (dates: string) => sorted((await get(`/public/activities?q=${token}&pageSize=60${dates}`)).body.items.map((a: { title: string }) => a.title));
    assert.deepEqual(await titles(`&from=${day}&to=${day}`), ALL_RUNS, `00:00, 01:30, 23:30 and 23:59:59.5 EAT on ${day} are that day`);
    assert.deepEqual(await titles(`&from=${dayBefore}&to=${dayBefore}`), [], `00:00 and 01:30 EAT on ${day} (21:00 and 22:30 UTC on ${dayBefore}) are not on ${dayBefore}`);
    assert.deepEqual(await titles(`&from=${dayAfter}&to=${dayAfter}`), [NEXT.run], `23:30 and 23:59:59.5 EAT on ${day} are not on ${dayAfter}; 00:00 EAT on ${dayAfter} is`);
    assert.deepEqual(await titles(`&from=${day}`), sorted([...ALL_RUNS, NEXT.run]), 'from alone: from 00:00 EAT');
    assert.deepEqual(await titles(`&to=${dayBefore}`), [], 'to alone: until 23:59:59.999 EAT');
    assert.deepEqual(await titles(`&to=${day}`), ALL_RUNS, `to alone: 00:00 EAT on ${dayAfter} is after ${day}`);
    // As before: a value that starts with a date is read by its first 10 characters; no dates, no filter.
    assert.deepEqual(await titles(`&from=${day}T12:00:00Z&to=${day}T00:00:00Z`), ALL_RUNS, 'the first 10 characters are the day');
    assert.deepEqual(await titles(''), sorted([...ALL_RUNS, NEXT.run]), 'no dates: no date filter');
  });

  test('Explore events: GET /public/events?from=&to=', async () => {
    const titles = async (from: string, to = from) => sorted((await get(`/public/events?q=${token}&pageSize=60&from=${from}&to=${to}`)).body.items.map((e: { title: string }) => e.title));
    assert.deepEqual(await titles(day), ALL_SHOWS, `00:00, 01:30, 23:30 and 23:59:59.5 EAT on ${day} are that day`);
    assert.deepEqual(await titles(dayBefore), [], `00:00 and 01:30 EAT on ${day} (21:00 and 22:30 UTC on ${dayBefore}) are not on ${dayBefore}`);
    assert.deepEqual(await titles(dayAfter), [NEXT.show], `23:30 and 23:59:59.5 EAT on ${day} are not on ${dayAfter}; 00:00 EAT on ${dayAfter} is`);
  });

  test('Search: GET /public/search?from=&to= (activities, events and tournaments)', async () => {
    const titles = async (from: string, to = from) => sorted((await get(`/public/search?q=${token}&from=${from}&to=${to}`)).body.results.filter((r: { type: string }) => ['activity', 'event', 'tournament'].includes(r.type)).map((r: { title: string }) => r.title));
    assert.deepEqual(await titles(day), EVERYTHING, `00:00, 01:30, 23:30 and 23:59:59.5 EAT on ${day} are that day`);
    assert.deepEqual(await titles(dayBefore), [], `00:00 and 01:30 EAT on ${day} (21:00 and 22:30 UTC on ${dayBefore}) are not on ${dayBefore}`);
    assert.deepEqual(await titles(dayAfter), ALL_NEXT, `23:30 and 23:59:59.5 EAT on ${day} are not on ${dayAfter}; 00:00 EAT on ${dayAfter} is`);
  });

  test('Discover: GET /public/experiences-discover?from=&to= (activities, events and tournaments)', async () => {
    const titles = async (from: string, to = from) => sorted((await get(`/public/experiences-discover?q=${token}&from=${from}&to=${to}`)).body.items.map((c: { title: string }) => c.title));
    assert.deepEqual(await titles(day), EVERYTHING, `00:00, 01:30, 23:30 and 23:59:59.5 EAT on ${day} are that day`);
    assert.deepEqual(await titles(dayBefore), [], `00:00 and 01:30 EAT on ${day} (21:00 and 22:30 UTC on ${dayBefore}) are not on ${dayBefore}`);
    assert.deepEqual(await titles(dayAfter), ALL_NEXT, `23:30 and 23:59:59.5 EAT on ${day} are not on ${dayAfter}; 00:00 EAT on ${dayAfter} is`);
  });
});

describe('the sports schedule counts East Africa days', () => {
  /** The East Africa days each range covers when today is `today`. */
  const RANGES = (today: string) => ({
    'range=today': [today],
    'range=week': daysFrom(today, 7),
    'range=next': daysFrom(shift(today, 7), 7),
    'range=last': daysFrom(shift(today, -7), 7),
    'mode=results': daysFrom(shift(today, -7), 8), // results by default: the last week and today
  });
  const providerDays = (items: { source: string; date: string }[]) => sorted([...new Set(items.filter((f) => f.source === 'PROVIDER').map((f) => eatDay(Date.parse(f.date))))]);

  for (const { at, today } of INSTANTS) {
    test(`local matches: today, the coming week, the last week and results are East Africa days (${at})`, async () => {
      useProvider('none');
      pinTo(at);
      const [weekAgoStart, yesterdayLate, todayEarly, todayLate, tomorrowStart, tomorrowEarly] = [`${shift(today, -7)} 00:00`, `${shift(today, -1)} 23:30`, `${today} 01:30`, `${today} 23:30`, `${shift(today, 1)} 00:00`, `${shift(today, 1)} 01:30`];
      const edges = [weekAgoStart, yesterdayLate, todayEarly, todayLate, tomorrowStart, tomorrowEarly];
      const listed = async (query: string, finished = false) => {
        const r = await get(`/public/sports/schedule?${query}&league=local:${leagueSlug}`);
        const labels = new Set(r.body.items.map((f: { matchId: string }) => labelOf.get(f.matchId)));
        return edges.filter((label) => labels.has(finished ? `${label} FT` : label));
      };
      assert.deepEqual(await listed('mode=fixtures&range=today'), [todayEarly, todayLate], `today is ${today}, 00:00 to 24:00 EAT (00:00 tomorrow is not today)`);
      assert.deepEqual(await listed('mode=fixtures&range=week'), [todayEarly, todayLate, tomorrowStart, tomorrowEarly], 'the coming week starts at 00:00 EAT today');
      assert.deepEqual(await listed('mode=fixtures&range=last'), [weekAgoStart, yesterdayLate], 'the last week runs from 00:00 EAT seven days ago to 00:00 EAT today');
      assert.deepEqual(await listed('mode=results', true), [weekAgoStart, yesterdayLate, todayEarly, todayLate], 'results run from 00:00 EAT seven days ago to the end of today, 24:00 EAT');
    });
  }

  for (const { at, today } of INSTANTS) {
    test(`API-Football is asked for the East Africa days of every range (${at})`, async () => {
      useProvider('api-football');
      pinTo(at);
      const fixture = (date: string, short: 'NS' | 'FT') => ({ fixture: { id: Number(date.replace(/-/g, '')) * 10 + (short === 'FT' ? 1 : 0), date: `${date}T15:00:00+03:00`, status: { short, long: short, elapsed: short === 'FT' ? 90 : null } }, league: { id: 39, name: 'Premier League', logo: '' }, teams: { home: { id: 33, name: 'Home', logo: '', winner: null }, away: { id: 40, name: 'Away', logo: '', winner: null } }, goals: short === 'FT' ? { home: 1, away: 0 } : { home: null, away: null } });
      for (const [query, want] of Object.entries(RANGES(today))) {
        const asked: string[] = [];
        // A new answer for each range (this also empties the cache, so every day is asked for).
        setSportsFetch(async (url) => {
          const u = new URL(String(url));
          const date = u.searchParams.get('date');
          if (u.pathname !== '/fixtures' || !date) return json({ errors: { plan: 'Not part of this test.' }, response: [] });
          asked.push(date);
          return json({ response: [fixture(date, 'NS'), fixture(date, 'FT')] });
        });
        const r = await get(`/public/sports/schedule?${query}`);
        assert.deepEqual(sorted([...new Set(asked)]), want, `${query}: the days asked for (API-Football's days are East Africa days)`);
        assert.deepEqual(providerDays(r.body.items), want, `${query}: the days shown`);
      }
    });
  }

  for (const { at, today } of INSTANTS) {
    test(`TheSportsDB gives the East Africa days of every range (${at})`, async () => {
      useProvider('thesportsdb');
      pinTo(at);
      const event = (utcDay: string, time: string, status: 'NS' | 'FT') => ({ idEvent: `${utcDay.replace(/-/g, '')}${time.slice(0, 2)}${status === 'FT' ? 1 : 0}`, idLeague: '4328', strLeague: 'English Premier League', idHomeTeam: '1', idAwayTeam: '2', strHomeTeam: 'Home', strAwayTeam: 'Away', intHomeScore: status === 'FT' ? '1' : null, intAwayScore: status === 'FT' ? '0' : null, strTimestamp: `${utcDay}T${time}`, strStatus: status });
      for (const [query, want] of Object.entries(RANGES(today))) {
        const asked: string[] = [];
        setSportsDbFetch(async (url) => {
          const u = String(url);
          if (u.includes('all_leagues.php')) return json({ leagues: [{ idLeague: '4328', strLeague: 'English Premier League', strSport: 'Soccer' }] });
          const utcDay = /eventsday\.php\?d=(\d{4}-\d{2}-\d{2})/.exec(u)?.[1];
          if (!utcDay) return json({});
          asked.push(utcDay);
          // 12:00 UTC is 15:00 EAT that day; 22:30 UTC is 01:30 EAT the next day.
          return json({ events: [event(utcDay, '12:00:00', 'NS'), event(utcDay, '12:00:00', 'FT'), event(utcDay, '22:30:00', 'NS'), event(utcDay, '22:30:00', 'FT')] });
        });
        const r = await get(`/public/sports/schedule?${query}`);
        // TheSportsDB's lists are UTC days: an East Africa day is its UTC day and the evening before.
        assert.deepEqual(sorted([...new Set(asked)]), [shift(want[0]!, -1), ...want], `${query}: the UTC lists asked for`);
        assert.deepEqual(providerDays(r.body.items), want, `${query}: the East Africa days shown`);
      }
    });
  }
});
