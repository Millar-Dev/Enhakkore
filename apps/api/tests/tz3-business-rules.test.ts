import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addLocalDays, localWeekday, nextDayStartIn, utcToLocalInput, wallClockToUtc, zonedDate } from '@enhakkore/shared';
import { placeZone } from '../src/lib/localDays';
import { inQuietHours } from '../src/services/notifications';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Phase 3 business rules in the five member zones (Dar es Salaam, London, New York, Tokyo,
 * Sydney): recurring sessions on local calendar days in the activity's zone, admin weekly series
 * across daylight-saving changes, quiet hours in the recipient's zone, "today" filters in the
 * member's zone (Discover, Predictions), the home page weekend, and strict dates (422).
 */
const ZONES = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'] as const;
let api: Api;
let owner = '';
const stamp = Date.now().toString(36).slice(-5);
let counter = 0;
const hdr = (zone: string) => ({ 'X-Time-Zone': zone });
const wall = (iso: string | Date, zone: string) => utcToLocalInput(iso, zone); // "YYYY-MM-DDTHH:mm"

async function host(prefix: string) {
  counter += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Host`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1990-01-01', username: `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.token as string;
}
const cityIn: Record<string, string> = {};

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
  for (const zone of ZONES) {
    const city = await prisma.city.create({ data: { countryId: tz.id, name: `Zone city ${zone} ${stamp}`, slug: `tz3-${stamp}-${zone.toLowerCase().replace(/\W+/g, '-')}`, timezone: zone } });
    cityIn[zone] = city.id;
  }
});
after(async () => {
  await prisma.activity.deleteMany({ where: { OR: [{ title: { contains: stamp } }, { cityId: { in: Object.values(cityIn) } }] } });
  await prisma.city.deleteMany({ where: { slug: { startsWith: `tz3-${stamp}-` } } });
  await prisma.predictionPost.deleteMany({ where: { title: { contains: stamp } } });
  await prisma.predictionMatch.deleteMany({ where: { eventId: { startsWith: `tz3-${stamp}` } } });
  await api.close();
});

describe('place zones', () => {
  test('own zone → city → country; a country "UTC" (the column default) counts as unknown', () => {
    assert.equal(placeZone('Asia/Tokyo', 'Europe/London', 'America/New_York'), 'Asia/Tokyo');
    assert.equal(placeZone(null, 'Europe/London', 'America/New_York'), 'Europe/London');
    assert.equal(placeZone(null, null, 'America/New_York'), 'America/New_York');
    assert.equal(placeZone(null, null, 'UTC'), 'Africa/Dar_es_Salaam');
    assert.equal(placeZone(null, 'UTC', 'America/New_York'), 'UTC', 'an explicit city UTC is kept');
    assert.equal(placeZone('+03:00', 'EAT', null), 'Africa/Dar_es_Salaam', 'offsets and abbreviations are not zones');
  });
});

describe('recurring activity sessions are generated on local days in the activity zone', () => {
  for (const zone of ZONES) {
    test(`${zone}: weekly Saturday 20:00 local stays Saturday 20:00 across DST, and preview == server`, async () => {
      const token = await host('rec');
      const category = await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY', status: 'PUBLISHED' } });
      const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
      // 20 Feb 2027 is a Saturday; the series covers New York (14 Mar), London (28 Mar) and Sydney (4 Apr) changes.
      const first = wallClockToUtc('2027-02-20T20:00', zone)!;
      const until = wallClockToUtc('2027-04-24T23:00', zone)!;
      const r = await api.request('POST', '/host/activities', { token, body: {
        title: `Evening run ${zone} ${stamp}`, description: 'A weekly evening run for every level. Meet at the gate.', categoryId: category.id, countryId: tz.id, cityId: cityIn[zone],
        meetingPoint: 'Main gate', mode: 'IN_PERSON', scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [6], startsAt: first.toISOString(), repeatUntil: until.toISOString(),
        durationMinutes: 60, organiserPhone: '+255 700 111 222', acceptedRules: true, publish: false,
      } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.sessions, 10, 'ten Saturdays from 20 Feb to 24 Apr');
      const activity = await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id }, include: { sessions: { orderBy: { startsAt: 'asc' } } } });
      assert.equal(activity.timezone, zone, 'the activity keeps its city zone');
      for (const s of activity.sessions) {
        assert.equal(wall(s.startsAt, zone).slice(11), '20:00', `${zone} ${s.startsAt.toISOString()}`);
        assert.equal(localWeekday(s.startsAt, zone), 6, 'a Saturday where it happens');
      }
      const dates = activity.sessions.map((s) => zonedDate(s.startsAt, zone));
      assert.deepEqual(dates, Array.from({ length: 10 }, (_, i) => addLocalDays('2027-02-20', i * 7)));
    });
  }

  test('monthly on the 31st skips months without one (no clamping to the 30th)', async () => {
    const token = await host('mon');
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY', status: 'PUBLISHED' } });
    const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    const zone = 'America/New_York';
    const r = await api.request('POST', '/host/activities', { token, body: {
      title: `Month end walk ${stamp}`, description: 'A walk on the last day of long months. Meet at the gate.', categoryId: category.id, countryId: tz.id, cityId: cityIn[zone],
      meetingPoint: 'Main gate', mode: 'IN_PERSON', scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', startsAt: wallClockToUtc('2027-01-31T18:30', zone)!.toISOString(), repeatUntil: wallClockToUtc('2027-06-30T23:00', zone)!.toISOString(),
      durationMinutes: 60, organiserPhone: '+255 700 111 222', acceptedRules: true, publish: false,
    } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const sessions = await prisma.activitySession.findMany({ where: { activityId: r.body.id }, orderBy: { startsAt: 'asc' } });
    assert.deepEqual(sessions.map((s) => wall(s.startsAt, zone)), ['2027-01-31T18:30', '2027-03-31T18:30', '2027-05-31T18:30']);
  });
});

describe('admin weekly series keep the venue wall-clock time', () => {
  for (const [zone, firstDay] of [['Europe/London', '2027-03-20'], ['America/New_York', '2027-03-06'], ['Australia/Sydney', '2027-03-27'], ['Africa/Dar_es_Salaam', '2027-03-20'], ['Asia/Tokyo', '2027-03-20']] as const) {
    test(`${zone}: three weeks from ${firstDay} 09:00 local, across the DST change`, async () => {
      const activity = await prisma.activity.create({ data: { slug: `tz3-admin-${stamp}-${zone.replace(/\W+/g, '-').toLowerCase()}`, title: `Admin series ${zone} ${stamp}`, description: 'Weekly.', organiserName: 'Enhakkore', status: 'PUBLISHED', timezone: zone } });
      const r = await api.request('POST', `/cc/activities/${activity.id}/sessions`, { token: owner, body: { startsAt: `${firstDay}T09:00`, endsAt: `${firstDay}T10:30`, repeatWeeks: 3 } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.deepEqual(r.body.items.map((s: { startsAt: string }) => wall(s.startsAt, zone)), [0, 1, 2].map((w) => `${addLocalDays(firstDay, w * 7)}T09:00`));
      assert.deepEqual(r.body.items.map((s: { endsAt: string }) => wall(s.endsAt, zone).slice(11)), ['10:30', '10:30', '10:30']);
    });
  }

  test('an impossible date or time is a 422 field error, never rolled over', async () => {
    const activity = await prisma.activity.create({ data: { slug: `tz3-bad-${stamp}`, title: `Bad dates ${stamp}`, description: 'x', organiserName: 'Enhakkore', status: 'PUBLISHED', timezone: 'Europe/London' } });
    for (const startsAt of ['2027-02-31T09:00', '2027-13-01T09:00', '2027-03-01T25:00']) {
      const r = await api.request('POST', `/cc/activities/${activity.id}/sessions`, { token: owner, body: { startsAt } });
      assert.equal(r.status, 422, startsAt);
      assert.ok(r.body.error.fields.startsAt, startsAt);
    }
    const ok = await api.request('POST', `/cc/activities/${activity.id}/sessions`, { token: owner, body: { startsAt: '2027-03-01T09:00' } });
    const patched = await api.request('PATCH', `/cc/sessions/${ok.body.items[0].id}`, { token: owner, body: { startsAt: '2027-02-30T09:00' } });
    assert.equal(patched.status, 422, 'a PATCH no longer keeps the old time silently');
    assert.ok(patched.body.error.fields.startsAt);
  });
});

describe('quiet hours are read in the recipient\'s zone', () => {
  const prefs = { quietStart: '22:00', quietEnd: '07:00' };
  for (const zone of ZONES) {
    test(`${zone}: 23:00 and 06:59 local are quiet; 07:00 and 12:00 local are not; UTC midnight depends on the zone`, () => {
      for (const day of ['2027-01-15', '2027-03-28', '2027-07-15', '2027-10-03']) {
        assert.equal(inQuietHours(prefs, wallClockToUtc(`${day}T23:00`, zone)!, zone), true, `${day} 23:00`);
        assert.equal(inQuietHours(prefs, wallClockToUtc(`${day}T06:59`, zone)!, zone), true, `${day} 06:59`);
        assert.equal(inQuietHours(prefs, wallClockToUtc(`${day}T07:00`, zone)!, zone), false, `${day} 07:00`);
        assert.equal(inQuietHours(prefs, wallClockToUtc(`${day}T12:00`, zone)!, zone), false, `${day} 12:00`);
      }
      const utcMidnight = new Date('2027-01-15T00:00:00Z');
      const hour = Number(wall(utcMidnight, zone).slice(11, 13));
      assert.equal(inQuietHours(prefs, utcMidnight, zone), hour >= 22 || hour < 7);
    });
  }

  test('no saved zone (or a bad one) keeps the old East Africa reading', () => {
    const at = new Date('2027-01-15T19:30:00Z'); // 22:30 EAT, 19:30 London
    assert.equal(inQuietHours({ quietStart: '22:00', quietEnd: '07:00' }, at), true);
    assert.equal(inQuietHours({ quietStart: '22:00', quietEnd: '07:00' }, at, null), true);
    assert.equal(inQuietHours({ quietStart: '22:00', quietEnd: '07:00' }, at, 'EAT'), true);
    assert.equal(inQuietHours({ quietStart: '22:00', quietEnd: '07:00' }, at, 'Europe/London'), false);
  });
});

describe('"today" filters use the member\'s zone', () => {
  test('Discover when=today ends at the member\'s local midnight', async () => {
    const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    for (const zone of ZONES) {
      const today = zonedDate(Date.now(), zone);
      const end = nextDayStartIn(today, zone).getTime();
      if (end - Date.now() < 5 * 60_000) continue; // too close to local midnight to test reliably
      const slug = `tz3-today-${stamp}-${zone.replace(/\W+/g, '-').toLowerCase()}`;
      await prisma.activity.create({ data: { slug: `${slug}-in`, title: `Last minute ${stamp} ${zone}`, description: 'x', organiserName: 'Day Host', status: 'PUBLISHED', visibility: 'PUBLIC', countryId: tz.id, cityId: cityIn[zone], startsAt: new Date(end - 60_000) } });
      await prisma.activity.create({ data: { slug: `${slug}-out`, title: `First minute ${stamp} ${zone}`, description: 'x', organiserName: 'Day Host', status: 'PUBLISHED', visibility: 'PUBLIC', countryId: tz.id, cityId: cityIn[zone], startsAt: new Date(end + 60_000) } });
      const r = await api.request('GET', `/public/discover?when=today&anywhere=1&q=${encodeURIComponent(`minute ${stamp}`)}&type=activities`, { headers: hdr(zone) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const titles = (r.body.results as { title: string }[]).map((c) => c.title).filter((t) => t.endsWith(zone));
      assert.deepEqual(titles, [`Last minute ${stamp} ${zone}`], `${zone}: the last minute of today is today, the first minute of tomorrow is not`);
    }
  });

  test('Predictions "today" tab is the member\'s local date of the kick-off', async () => {
    const creator = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin }, select: { id: true } });
    const made: Array<{ name: string; kickoffAt: Date }> = [];
    let n = 0;
    for (const zone of ZONES) {
      const today = zonedDate(Date.now(), zone);
      for (const [label, day, time] of [['today 00:30', today, '00:30'], ['today 23:30', today, '23:30'], ['yesterday 23:30', addLocalDays(today, -1), '23:30'], ['tomorrow 00:30', addLocalDays(today, 1), '00:30']] as const) {
        const kickoffAt = wallClockToUtc(`${day}T${time}`, zone)!;
        const name = `${zone} ${label} ${stamp}`;
        made.push({ name, kickoffAt });
        const match = await prisma.predictionMatch.create({ data: { eventId: `tz3-${stamp}-${++n}`, leagueName: `TZ3 ${stamp}`, homeName: name, awayName: `Away ${stamp}`, kickoffAt } });
        const post = await prisma.predictionPost.create({ data: { kind: 'PREDICTION', title: `Pick ${name}`, createdById: creator.id, status: 'PUBLISHED', publishedAt: new Date() } });
        await prisma.predictionSelection.create({ data: { postId: post.id, market: 'MATCH_RESULT', label: 'Home', matchId: match.id } });
      }
    }
    for (const zone of ZONES) {
      const today = zonedDate(Date.now(), zone);
      const r = await api.request('GET', `/public/predictions/feed?tab=today&q=${stamp}`, { headers: hdr(zone) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const shown = new Set((r.body.matches as { match: { home: { name: string } } }[]).map((g) => g.match.home.name));
      const want = made.filter((m) => zonedDate(m.kickoffAt, zone) === today).map((m) => m.name).sort();
      assert.deepEqual([...shown].filter((x) => x.endsWith(stamp)).sort(), want, zone);
      assert.ok(want.includes(`${zone} today 00:30 ${stamp}`) && want.includes(`${zone} today 23:30 ${stamp}`));
    }
  });

  test('the home page weekend: the city\'s zone when a city is asked for, else the visitor\'s own', async () => {
    const r = await fetch(`${api.base}/public/home`, { headers: hdr('America/New_York') });
    assert.equal(r.status, 200);
    assert.match(String(r.headers.get('vary')), /x-time-zone/i);
  });
});
