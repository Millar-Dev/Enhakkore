import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { TIME_ZONES, addLocalDays, dayStartIn, nextDayStartIn, previewSessionDates, recurrenceFromForm, utcDaysOverlapping, wallClockToUtc, zonedDate } from '@enhakkore/shared';
import { memberWhen, venueWhen } from '../src/lib/localDays';
import { clearExploreShared } from '../src/routes/explore';
import { sessionDates } from '../src/routes/host';
import { setSportsFetch } from '../src/services/liveSports';
import { sendDueReminders } from '../src/services/matchReminders';
import { inQuietHours } from '../src/services/notifications';
import { prisma, startApi, type Api } from './helpers';

/**
 * Phase 6: regression and compatibility across member zones, DST changes,
 * recurring schedules, sports days, notification texts, quiet hours and
 * zone-aware caching. Fixed instants, so the results do not depend on the
 * host's zone or the day the suite runs.
 */
const DAR = 'Africa/Dar_es_Salaam';
const MEMBERS = [DAR, 'Africa/Lagos', 'Europe/London', 'America/New_York', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Auckland', 'Asia/Kathmandu', 'Pacific/Chatham'] as const;
const stamp = Date.now().toString(36).slice(-6);
const wall = (at: Date | string, zone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)).replace(' ', 'T');
const local = (zone: string, day: string, time: string) => wallClockToUtc(`${day}T${time}`, zone)!;
const sorted = (list: string[]) => [...list].sort();

let api: Api;
const realNow = Date.now;
let pinned: { at: number; since: number } | null = null;
const SPORTS_ENV = ['API_FOOTBALL_KEY', 'THESPORTSDB_KEY', 'SPORTS_PROVIDER'] as const;
const savedEnv = Object.fromEntries(SPORTS_ENV.map((name) => [name, process.env[name]]));

before(async () => {
  Date.now = () => (pinned ? pinned.at + (realNow() - pinned.since) : realNow());
  api = await startApi();
});
afterEach(() => {
  pinned = null;
});
after(async () => {
  Date.now = realNow;
  setSportsFetch(null);
  for (const name of SPORTS_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  delete process.env.EXPLORE_SHARED_CACHE;
  await prisma.activity.deleteMany({ where: { slug: { startsWith: `tz6-${stamp}-` } } });
  await prisma.event.deleteMany({ where: { slug: { startsWith: `tz6-${stamp}-` } } });
  await prisma.notification.deleteMany({ where: { title: { contains: stamp } } });
  await prisma.matchReminder.deleteMany({ where: { matchId: { startsWith: `tz6-${stamp}` } } });
  await api.close();
});

/* ---------------------------------------------------- members in many zones */

describe('members in nine zones: automatic detection, a preferred zone, and no zone at all', () => {
  /** Per zone, a day 12 days ahead with things at its edges, the evening before and the morning after. */
  const plans = MEMBERS.map((zone, i) => {
    const day = addLocalDays(zonedDate(realNow(), zone), 12);
    const token = `tz6${stamp}m${i}`;
    const items = {
      start: local(zone, day, '00:00'),
      late: local(zone, day, '23:59'),
      eveBefore: local(zone, addLocalDays(day, -1), '23:59'),
      morningAfter: local(zone, addLocalDays(day, 1), '00:00'),
    };
    return { zone, day, token, items };
  });
  const titles = async (token: string, day: string, options: { zone?: string; auth?: string } = {}) => {
    const r = await api.request('GET', `/public/activities?q=${token}&pageSize=60&from=${day}&to=${day}`, {
      headers: options.zone ? { 'X-Time-Zone': options.zone } : {},
      token: options.auth,
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return sorted(r.body.items.map((a: { title: string }) => a.title.split(' ')[1]));
  };
  /** What a day in `zone` should hold, from the instants alone. */
  const want = (plan: (typeof plans)[number], zone: string) =>
    sorted(Object.entries(plan.items).filter(([, at]) => at >= dayStartIn(plan.day, zone) && at < nextDayStartIn(plan.day, zone)).map(([k]) => k));

  before(async () => {
    for (const p of plans) {
      for (const [key, at] of Object.entries(p.items)) {
        await prisma.activity.create({ data: { slug: `tz6-${stamp}-${p.token}-${key.toLowerCase()}`, title: `${p.token} ${key}`, description: 'A zone check.', organiserName: 'Zone Host', status: 'PUBLISHED', startsAt: at } });
      }
    }
  });

  for (const [i, zone] of MEMBERS.entries()) {
    test(`${zone}: header only, signed-in automatic, preferred zone that differs from the device, and no zone`, async () => {
      const p = plans[i]!;
      // Anonymous, device zone only.
      assert.deepEqual(await titles(p.token, p.day, { zone }), ['late', 'start']);
      const info = (await api.request('GET', '/public/time-zone', { headers: { 'X-Time-Zone': zone } })).body;
      assert.deepEqual(info, { timeZone: zone, source: 'device', device: zone });

      // Signed in with nothing saved: the device zone is used.
      const auto = await api.register('tz6auto');
      assert.deepEqual(await titles(p.token, p.day, { zone, auth: auto.token }), ['late', 'start']);

      // Saved zone differs from the device: the saved zone wins for the member's days.
      const device = MEMBERS[(i + 4) % MEMBERS.length]!;
      const pref = await api.register('tz6pref');
      assert.equal((await api.request('PATCH', '/me', { token: pref.token, body: { timeZone: zone } })).status, 200);
      assert.deepEqual(await titles(p.token, p.day, { zone: device, auth: pref.token }), ['late', 'start'], `saved ${zone}, device ${device}`);
      const prefInfo = (await api.request('GET', '/public/time-zone', { token: pref.token, headers: { 'X-Time-Zone': device } })).body;
      assert.deepEqual(prefInfo, { timeZone: zone, source: 'account', device });
      // The same device zone without the saved preference reads the device's day.
      assert.deepEqual(await titles(p.token, p.day, { zone: device }), want(p, device));

      // An existing member with no saved zone and an old client (no header): Dar es Salaam, as before.
      const legacy = await api.register('tz6legacy');
      assert.deepEqual(await titles(p.token, p.day, { auth: legacy.token }), want(p, DAR));
    });
  }
});

/* ------------------------------------------------------ DST and schedules */

/** Each zone's 2027 changes: [spring forward, fall back] as local Sundays. */
const DST_2027: Record<string, [string, string]> = {
  'America/New_York': ['2027-03-14', '2027-11-07'],
  'Europe/London': ['2027-03-28', '2027-10-31'],
  'Pacific/Auckland': ['2027-09-26', '2027-04-04'],
  'Pacific/Chatham': ['2027-09-26', '2027-04-04'],
  'Australia/Sydney': ['2027-10-03', '2027-04-04'],
};

describe('daylight-saving changes in the US, EU and Southern Hemisphere', () => {
  test('the changes are where we expect them (a 23-hour and a 25-hour day)', () => {
    for (const [zone, [spring, fall]] of Object.entries(DST_2027)) {
      assert.equal(nextDayStartIn(spring, zone).getTime() - dayStartIn(spring, zone).getTime(), 23 * 3600_000, `${zone} spring ${spring}`);
      assert.equal(nextDayStartIn(fall, zone).getTime() - dayStartIn(fall, zone).getTime(), 25 * 3600_000, `${zone} fall ${fall}`);
    }
  });

  test('a time that does not exist moves forward; a time that happens twice takes the first', () => {
    assert.equal(local('America/New_York', '2027-03-14', '02:30').toISOString(), '2027-03-14T07:30:00.000Z', '03:30 EDT');
    assert.equal(local('America/New_York', '2027-11-07', '01:30').toISOString(), '2027-11-07T05:30:00.000Z', '01:30 EDT, the first');
    assert.equal(local('Europe/London', '2027-03-28', '01:30').toISOString(), '2027-03-28T01:30:00.000Z', '02:30 BST');
    assert.equal(local('Europe/London', '2027-10-31', '01:30').toISOString(), '2027-10-31T00:30:00.000Z', '01:30 BST, the first');
    assert.equal(wall(local('Pacific/Auckland', '2027-09-26', '02:30'), 'Pacific/Auckland'), '2027-09-26T03:30');
    assert.equal(wall(local('Pacific/Chatham', '2027-09-26', '03:00'), 'Pacific/Chatham'), '2027-09-26T04:00');
  });

  for (const [zone, changes] of Object.entries(DST_2027)) {
    for (const change of changes) {
      for (const [every, step] of [['WEEKLY', 7], ['FORTNIGHTLY', 14]] as const) {
        test(`${zone}: ${every} on Sundays across ${change}`, () => {
          const first = addLocalDays(change, -2 * step);
          for (const time of ['01:30', '02:30', '09:00', '23:30']) {
            const until = local(zone, addLocalDays(change, 2 * step), '23:59').toISOString();
            const starts = sessionDates({ startsAt: local(zone, first, time).toISOString(), timeZone: zone, repeatEvery: every, repeatDays: [0], repeatUntil: until });
            assert.equal(starts.length, 5, `${time}: five sessions`);
            starts.forEach((s, k) => {
              const day = addLocalDays(first, k * step);
              assert.equal(zonedDate(s, zone), day, `${time} session ${k} on ${day}`);
              // Same wall-clock time every week; where it does not exist that day, the shared rule (moved forward).
              assert.equal(s.toISOString(), local(zone, day, time).toISOString(), `${time} on ${day}`);
            });
            const form = { scheduleType: 'RECURRING', repeatEvery: every, repeatDays: [0], startDate: first, startTime: time, repeatUntil: addLocalDays(change, 2 * step), customDates: [] };
            assert.deepEqual(previewSessionDates(form, zone), starts.map((s) => zonedDate(s, zone)), 'preview equals the server');
          }
        });
      }
    }
  }
});

describe('monthly schedules on the 29th, 30th and 31st', () => {
  const months = (year: number, day: number, from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i)
      .filter((m) => new Date(Date.UTC(year, m, 0)).getUTCDate() >= day)
      .map((m) => `${year}-${String(m).padStart(2, '0')}-${day}`);
  for (const zone of ['Pacific/Auckland', 'America/New_York', 'Asia/Kathmandu', 'Pacific/Chatham']) {
    for (const year of [2027, 2028]) {
      for (const day of [29, 30, 31]) {
        test(`${zone} ${year}: the ${day}th, skipping months without it${year === 2028 && day === 29 ? ' (29 Feb in a leap year)' : ''}`, () => {
          for (const [from, to] of [[1, 6], [7, 12]] as const) {
            const startDate = `${year}-${String(from).padStart(2, '0')}-${day}`;
            const repeatUntil = `${year}-${String(to).padStart(2, '0')}-${new Date(Date.UTC(year, to, 0)).getUTCDate()}`;
            const starts = sessionDates({ startsAt: local(zone, startDate, '23:30').toISOString(), timeZone: zone, repeatEvery: 'MONTHLY', repeatUntil: local(zone, repeatUntil, '23:59').toISOString() });
            const expected = months(year, day, from, to);
            assert.deepEqual(starts.map((s) => zonedDate(s, zone)), expected, `${startDate}..${repeatUntil}`);
            for (const s of starts) assert.equal(wall(s, zone).slice(11), '23:30');
            if (from === 1) assert.equal(expected.includes(`${year}-02-29`), year === 2028 && day === 29);
            const form = { scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', repeatDays: [], startDate, startTime: '23:30', repeatUntil, customDates: [] };
            assert.deepEqual(previewSessionDates(form, zone), expected, 'preview equals the server');
          }
        });
      }
    }
  }
});

/* ------------------------------------------------------------------ sports */

describe('sports fixtures either side of UTC midnight', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const HOURS = ['00:00:30', '00:30', '06:00', '12:00', '18:00', '23:30', '23:59:30'];
  for (const zone of MEMBERS) {
    for (const at of ['2027-01-20T23:59:30.000Z', '2027-01-21T00:00:30.000Z']) {
      test(`${zone} at ${at}: today is the member's whole day, from the UTC lists`, async () => {
        for (const name of SPORTS_ENV) delete process.env[name];
        Object.assign(process.env, { API_FOOTBALL_KEY: 'test-key', SPORTS_PROVIDER: 'api-football' });
        pinned = { at: Date.parse(at), since: realNow() };
        const today = zonedDate(at, zone);
        const rows: string[] = [];
        setSportsFetch(async (url) => {
          const u = new URL(String(url));
          const date = u.searchParams.get('date');
          if (u.pathname !== '/fixtures' || !date) return json({ errors: { plan: 'Not part of this test.' }, response: [] });
          assert.equal(u.searchParams.get('timezone'), 'UTC', 'the provider is always asked in UTC');
          const response = HOURS.map((h, i) => {
            const iso = `${date}T${h.length === 5 ? `${h}:00` : h}+00:00`;
            rows.push(new Date(iso).toISOString());
            return { fixture: { id: Number(date.replace(/-/g, '')) * 10 + i, date: iso, status: { short: 'NS', long: 'Not Started', elapsed: null } }, league: { id: 39, name: 'Premier League', logo: '' }, teams: { home: { id: 33, name: 'Home', logo: '', winner: null }, away: { id: 40, name: 'Away', logo: '', winner: null } }, goals: { home: null, away: null } };
          });
          return json({ response });
        });
        const r = await api.request('GET', '/public/sports/schedule?range=today', { headers: { 'X-Time-Zone': zone } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.timeZone, zone);
        const got = sorted([...new Set<string>(r.body.items.filter((f: { source: string }) => f.source === 'PROVIDER').map((f: { date: string }) => f.date))]);
        const start = dayStartIn(today, zone);
        const end = nextDayStartIn(today, zone);
        const expected = sorted([...new Set(rows)].filter((iso) => new Date(iso) >= start && new Date(iso) < end && new Date(iso).getTime() >= Date.parse(at) - 3 * 3600_000));
        for (const iso of got) assert.equal(zonedDate(iso, zone), today, `${iso} is on ${today} in ${zone}`);
        assert.ok(got.length > 0, 'some fixtures today');
        // Every provider fixture of the member's day that has not long started is listed.
        for (const iso of expected) assert.ok(got.includes(iso), `${iso} missing for ${zone} ${today}`);
        assert.equal(utcDaysOverlapping(today, zone).length, zone === 'Europe/London' ? 1 : 2, 'a UTC+0 day is one UTC list; any other zone needs two');
      });
    }
  }
});

/* ------------------------------------------------------ notification texts */

describe('push and notification texts', () => {
  test('a venue time reads the same for every member, labelled, in nine zones and both seasons', () => {
    const winter = new Date('2026-12-19T16:00:00Z');
    const summer = new Date('2027-07-01T16:00:00Z');
    const table: Record<string, [string, string]> = {
      [DAR]: ['Sat 19 Dec, 19:00 GMT+3', 'Thu 1 Jul, 19:00 GMT+3'],
      'Africa/Lagos': ['Sat 19 Dec, 17:00 GMT+1', 'Thu 1 Jul, 17:00 GMT+1'],
      'Europe/London': ['Sat 19 Dec, 16:00 GMT', 'Thu 1 Jul, 17:00 BST'],
      'America/New_York': ['Sat 19 Dec, 11:00 GMT-5', 'Thu 1 Jul, 12:00 GMT-4'],
      'Asia/Kolkata': ['Sat 19 Dec, 21:30 GMT+5:30', 'Thu 1 Jul, 21:30 GMT+5:30'],
      'Asia/Tokyo': ['Sun 20 Dec, 01:00 GMT+9', 'Fri 2 Jul, 01:00 GMT+9'],
      'Pacific/Auckland': ['Sun 20 Dec, 05:00 GMT+13', 'Fri 2 Jul, 04:00 GMT+12'],
      'Asia/Kathmandu': ['Sat 19 Dec, 21:45 GMT+5:45', 'Thu 1 Jul, 21:45 GMT+5:45'],
      'Pacific/Chatham': ['Sun 20 Dec, 05:45 GMT+13:45', 'Fri 2 Jul, 04:45 GMT+12:45'],
    };
    for (const zone of MEMBERS) {
      assert.deepEqual([venueWhen(winter, zone), venueWhen(summer, zone)], table[zone], zone);
      assert.doesNotMatch(venueWhen(winter, zone), /\bEAT\b|East Africa/);
    }
  });

  test('a member\'s own reminder (push text) is on their clock, with their label, in nine zones', async () => {
    const kickoffAt = new Date(realNow() + 20 * 60_000);
    const users: { id: string; zone: string | null }[] = [];
    for (const zone of [...MEMBERS, null]) {
      const u = await prisma.user.create({ data: { email: `tz6-${stamp}-${(zone ?? 'none').replace(/\W+/g, '-').toLowerCase()}@test.local`, name: 'Zone fan', passwordHash: 'x', timeZone: zone } });
      users.push({ id: u.id, zone });
      await prisma.matchReminder.create({ data: { userId: u.id, source: 'LOCAL', matchId: `tz6-${stamp}-${u.id}`, title: `Derby ${stamp}`, kickoffAt, link: '/sports' } });
    }
    await sendDueReminders();
    for (const u of users) {
      const zone = u.zone ?? DAR;
      // Worked out with Intl directly, not with the helper under test.
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(kickoffAt);
      const label = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' }).formatToParts(kickoffAt).find((p) => p.type === 'timeZoneName')!.value;
      const n = await prisma.notification.findFirstOrThrow({ where: { userId: u.id, title: { contains: stamp } } });
      assert.equal(n.body, `Kick-off ${time} ${label}.`, zone);
      assert.equal(n.body, `Kick-off ${memberWhen(kickoffAt, u.zone, 'time')}.`);
    }
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  });
});

describe('quiet hours in the member\'s zone', () => {
  const windows = [
    { quietStart: '22:00', quietEnd: '07:00' }, // crosses midnight
    { quietStart: '00:00', quietEnd: '06:00' },
    { quietStart: '13:00', quietEnd: '15:00' },
  ];
  const TIMES = ['00:00', '00:30', '05:59', '06:00', '06:59', '07:00', '12:59', '13:00', '14:59', '15:00', '21:59', '22:00', '23:59'];
  const quietAt = (w: { quietStart: string; quietEnd: string }, time: string) =>
    w.quietStart <= w.quietEnd ? time >= w.quietStart && time < w.quietEnd : time >= w.quietStart || time < w.quietEnd;
  for (const zone of [...MEMBERS, 'Australia/Sydney']) {
    test(`${zone}: on ordinary days and on both change days`, () => {
      const days = ['2027-01-15', '2027-07-15', ...(DST_2027[zone] ?? [])];
      for (const day of days) {
        for (const time of TIMES) {
          const at = local(zone, day, time);
          if (wall(at, zone).slice(11) !== time) continue; // a time that does not exist that day
          for (const w of windows) assert.equal(inQuietHours(w, at, zone), quietAt(w, time), `${zone} ${day} ${time} ${w.quietStart}-${w.quietEnd}`);
        }
      }
    });
  }
  test('members with no saved zone keep the Dar es Salaam reading', () => {
    const at = local(DAR, '2027-01-15', '22:30');
    assert.equal(inQuietHours(windows[0]!, at, null), true);
    assert.equal(inQuietHours(windows[0]!, at, 'Europe/London'), false, '19:30 in London');
  });
});

/* ----------------------------------------------------------------- caching */

describe('public caching never mixes zones', () => {
  test('every zone-dependent public answer varies by X-Time-Zone', async () => {
    const day = addLocalDays(zonedDate(realNow(), DAR), 3);
    for (const path of [
      `/public/activities?from=${day}&to=${day}`,
      `/public/events?from=${day}&to=${day}`,
      `/public/search?q=run&from=${day}&to=${day}`,
      `/public/experiences-discover?from=${day}&to=${day}`,
      `/public/xp/explore?tab=events&from=${day}`,
      '/public/sports/schedule?range=today',
      '/public/time-zone',
    ]) {
      const r = await fetch(`${api.base}${path}`, { headers: { 'X-Time-Zone': 'Pacific/Chatham' } });
      assert.equal(r.status, 200, path);
      assert.match(String(r.headers.get('vary')), /x-time-zone/i, path);
      assert.doesNotMatch(String(r.headers.get('cache-control')), /s-maxage|immutable/, `${path} is not shared-cached without the zone`);
    }
  });

  test('the Explore answer cache keeps each zone\'s day apart (it used to key by URL only)', async () => {
    process.env.EXPLORE_SHARED_CACHE = 'on';
    clearExploreShared();
    try {
      const day = addLocalDays(zonedDate(realNow(), DAR), 9);
      // 02:00 UTC on the day: on it in Dar (from 21:00 UTC the evening before), before it in New York (from 05:00 UTC).
      await prisma.event.create({ data: { slug: `tz6-${stamp}-cache`, title: `Cache ${stamp}`, description: 'A cache check.', status: 'PUBLISHED', startsAt: new Date(`${day}T02:00:00Z`) } });
      const ask = async (zone?: string) => {
        const r = await api.request('GET', `/public/xp/explore?tab=events&q=Cache%20${stamp}&from=${day}`, { headers: zone ? { 'X-Time-Zone': zone } : {} });
        assert.equal(r.status, 200);
        return r.body.items.map((c: { title: string }) => c.title) as string[];
      };
      assert.deepEqual(await ask(DAR), [`Cache ${stamp}`]);
      assert.deepEqual(await ask('America/New_York'), [], 'New York is not handed the Dar answer');
      assert.deepEqual(await ask(), [`Cache ${stamp}`], 'no header: Dar');
      assert.deepEqual(await ask('America/New_York'), [], 'still apart once both are cached');
      assert.deepEqual(await ask(DAR), [`Cache ${stamp}`]);
    } finally {
      delete process.env.EXPLORE_SHARED_CACHE;
      clearExploreShared();
    }
  });
});

/* ------------------------------------------ host preview == server sessions */

describe('host preview equals the server sessions (property loop)', () => {
  // A small seeded generator: the same cases on every run.
  let seed = 0x7a6;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const zones = [...new Set([...MEMBERS, 'Australia/Sydney', 'America/Sao_Paulo', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tehran', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC', ...TIME_ZONES.map((z) => z.id)])];
  const times = ['00:00', '00:15', '01:30', '02:30', '03:00', '09:00', '12:00', '19:45', '23:30', '23:59'];

  test('600 generated schedules across every listed zone', () => {
    let checked = 0;
    for (let n = 0; n < 600; n++) {
      const zone = n < zones.length ? zones[n]! : pick(zones);
      const startDate = addLocalDays('2026-12-01', Math.floor(rand() * 800));
      const repeatEvery = pick(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM', 'NONE'] as const);
      const repeatDays = repeatEvery === 'WEEKLY' || repeatEvery === 'FORTNIGHTLY' ? [...new Set(Array.from({ length: 1 + Math.floor(rand() * 3) }, () => Math.floor(rand() * 7)))].sort() : [];
      const repeatUntil = rand() < 0.5 ? addLocalDays(startDate, Math.floor(rand() * 200)) : '';
      const customDates = repeatEvery === 'CUSTOM' ? Array.from({ length: 1 + Math.floor(rand() * 4) }, () => addLocalDays(startDate, Math.floor(rand() * 300))) : [];
      const form = { scheduleType: repeatEvery === 'NONE' ? 'ONE_OFF' : 'RECURRING', repeatEvery, repeatDays, startDate, startTime: pick(times), repeatUntil, customDates };
      const input = recurrenceFromForm(form, zone);
      if (!input) continue;
      const server = sessionDates({
        startsAt: (input.startsAt as Date).toISOString(),
        timeZone: zone,
        repeatEvery: form.repeatEvery,
        repeatDays: form.repeatDays,
        repeatUntil: input.repeatUntil ? (input.repeatUntil as Date).toISOString() : undefined,
        customDates: (input.customDates as Date[] | undefined)?.map((d) => d.toISOString()),
      });
      assert.deepEqual(previewSessionDates(form, zone), server.map((d) => zonedDate(d, zone)), `${zone} ${JSON.stringify(form)}`);
      for (const s of server) assert.equal(s.toISOString(), local(zone, zonedDate(s, zone), form.startTime).toISOString(), `${zone} same local time`);
      checked++;
    }
    assert.ok(checked >= 400, `checked ${checked} (one-off forms make no series)`);
  });
});
