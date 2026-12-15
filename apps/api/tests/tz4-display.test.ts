import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { previewSessionDates, recurrenceFromForm, wallClockToUtc, zonedDate } from '@enhakkore/shared';
import { memberWhen, plainDay, venueWhen } from '../src/lib/localDays';
import { sessionDates } from '../src/routes/host';
import { sendDueReminders } from '../src/services/matchReminders';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Phase 4 display rules on the API side: host previews equal the server's
 * sessions in the five member zones; notification texts print the venue's time
 * with a zone label (never a bare "EAT"); a member's own reminder uses their
 * zone; date-only values are never shifted through a zone.
 */
const ZONES = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'] as const;
const stamp = Date.now().toString(36).slice(-5);
let api: Api;
let owner = '';

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await prisma.matchReminder.deleteMany({ where: { matchId: { startsWith: `tz4-${stamp}` } } });
  await prisma.notification.deleteMany({ where: { title: { contains: stamp } } });
  await prisma.activity.deleteMany({ where: { title: { contains: stamp } } });
  await api.close();
});

describe('host previews equal the sessions the API saves (five zones)', () => {
  // The same fields the website builder, the activity wizard and the Android builder hold.
  const forms = [
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [6], startDate: '2027-02-20', startTime: '20:00', repeatUntil: '2027-04-24', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [0, 2, 4], startDate: '2027-03-10', startTime: '00:15', repeatUntil: '', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'FORTNIGHTLY', repeatDays: [5], startDate: '2027-03-05', startTime: '23:45', repeatUntil: '2027-06-30', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', repeatDays: [], startDate: '2027-01-31', startTime: '07:00', repeatUntil: '', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [0], startDate: '2027-03-28', startTime: '02:30', repeatUntil: '2027-05-01', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'CUSTOM', repeatDays: [], startDate: '2027-03-14', startTime: '02:30', repeatUntil: '', customDates: ['2027-04-04', '2027-03-14', '2027-10-31'] },
  ];
  for (const zone of ZONES) {
    test(zone, () => {
      for (const form of forms) {
        // What the clients send (instants from the local fields, as publishBody / ActivityWizard do).
        const input = recurrenceFromForm(form, zone)!;
        const body = {
          startsAt: input.startsAt as Date,
          repeatUntil: input.repeatUntil ? (input.repeatUntil as Date).toISOString() : undefined,
          customDates: (input.customDates as Date[] | undefined)?.map((d) => d.toISOString()),
        };
        const server = sessionDates({ startsAt: body.startsAt.toISOString(), timeZone: zone, repeatEvery: form.repeatEvery, repeatDays: form.repeatDays, repeatUntil: body.repeatUntil, customDates: body.customDates });
        assert.deepEqual(previewSessionDates(form, zone), server.map((d) => zonedDate(d, zone)), `${zone} ${form.repeatEvery} ${form.startDate}`);
        assert.ok(server.length > 0);
        for (const start of server) assert.equal(start.toISOString(), wallClockToUtc(`${zonedDate(start, zone)}T${form.startTime}`, zone)!.toISOString(), 'same local time every session');
      }
    });
  }
});

describe('text helpers', () => {
  const at = new Date('2026-12-19T16:00:00Z');
  test('venue time with its zone label, the same text for every reader', () => {
    assert.equal(venueWhen(at, 'Africa/Dar_es_Salaam'), 'Sat 19 Dec, 19:00 GMT+3');
    assert.equal(venueWhen(at, 'Europe/London'), 'Sat 19 Dec, 16:00 GMT');
    assert.equal(venueWhen(at, 'America/New_York'), 'Sat 19 Dec, 11:00 GMT-5');
    assert.equal(venueWhen(at, 'Asia/Tokyo'), 'Sun 20 Dec, 01:00 GMT+9');
    assert.equal(venueWhen(at, 'Australia/Sydney'), 'Sun 20 Dec, 03:00 GMT+11');
    assert.equal(venueWhen(new Date('2027-07-01T16:00:00Z'), 'Europe/London'), 'Thu 1 Jul, 17:00 BST');
    assert.equal(venueWhen(at, null), 'Sat 19 Dec, 19:00 GMT+3', 'no zone: Dar es Salaam, still labelled');
    assert.equal(venueWhen(at, 'Asia/Tokyo', 'weekday'), 'Sun 20 Dec');
  });
  test('a member\'s own time uses their zone and says which', () => {
    assert.equal(memberWhen(at, 'America/New_York', 'time'), '11:00 GMT-5');
    assert.equal(memberWhen(at, null, 'time'), '19:00 GMT+3');
  });
  test('date-only values keep their calendar date in every host zone', () => {
    assert.equal(plainDay(new Date('2027-03-14T00:00:00Z')), '14 Mar 2027');
    assert.equal(plainDay(new Date('2027-03-14T12:00:00Z')), '14 Mar 2027');
  });
});

describe('notification texts', () => {
  test('match reminders show kick-off on each member\'s own clock, never "East Africa time"', async () => {
    const kickoffAt = new Date(Date.now() + 20 * 60_000);
    const users = [];
    for (const zone of [...ZONES, null]) {
      const u = await prisma.user.create({ data: { email: `tz4-${stamp}-${zone ?? 'none'}@test.local`.toLowerCase().replace(/\//g, '-'), name: 'Zone fan', passwordHash: 'x', timeZone: zone } });
      users.push({ id: u.id, zone });
      await prisma.matchReminder.create({ data: { userId: u.id, source: 'LOCAL', matchId: `tz4-${stamp}-${u.id}`, title: `Derby ${stamp}`, kickoffAt, link: '/sports' } });
    }
    await sendDueReminders();
    for (const u of users) {
      const n = await prisma.notification.findFirstOrThrow({ where: { userId: u.id, title: { contains: stamp } } });
      assert.equal(n.body, `Kick-off ${memberWhen(kickoffAt, u.zone, 'time')}.`);
      assert.doesNotMatch(n.body, /East Africa|\bEAT\b/);
    }
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  });

  test('admin session changes name the session in the venue\'s time with its label', async () => {
    for (const zone of ['Europe/London', 'Asia/Tokyo'] as const) {
      const activity = await prisma.activity.create({ data: { slug: `tz4-${stamp}-${zone.replace(/\W+/g, '-').toLowerCase()}`, title: `Notice ${zone} ${stamp}`, description: 'x', organiserName: 'Enhakkore', status: 'PUBLISHED', timezone: zone } });
      const made = await api.request('POST', `/cc/activities/${activity.id}/sessions`, { token: owner, body: { startsAt: '2027-03-27T23:30' } });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const member = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.traveler } });
      await prisma.sessionRegistration.create({ data: { sessionId: made.body.items[0].id, userId: member.id } });
      const r = await api.request('PATCH', `/cc/sessions/${made.body.items[0].id}`, { token: owner, body: { status: 'CANCELLED' } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const n = await prisma.notification.findFirstOrThrow({ where: { userId: member.id, title: { contains: `Notice ${zone} ${stamp}` } } });
      const label = zone === 'Europe/London' ? 'GMT' : 'GMT+9';
      assert.equal(n.body, `The session on Sat 27 Mar, 23:30 ${label} was cancelled.`);
      await prisma.notification.deleteMany({ where: { id: n.id } });
    }
  });
});
