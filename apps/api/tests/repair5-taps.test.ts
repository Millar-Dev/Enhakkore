import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, openDeparture, prisma, startApi, type Api } from './helpers';

/**
 * Repair 5, D-4: repeated taps count one person once.
 * Audit evidence: one member joining 6 times took 6 places; one request
 * approved 5 times at once took 2; 3 joins + 1 leave left 2 places used by
 * nobody; 4 applications for one departure made 4 bookings and 4 seats.
 */
let api: Api;
let owner: string;
const stamp = Date.now().toString(36);
let n = 0;
const DAY = 86_400_000;
const ROUNDS = 3;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin, DEMO_PASSWORD);
});
after(async () => api.close());

const activity = (over: { joinMode?: string; capacity?: number | null } = {}) =>
  prisma.activity.create({
    data: {
      slug: `r5-tap-${stamp}-${++n}`, title: `Repair 5 tap check ${n}`, description: 'Repeated taps', organiserName: 'Host', status: 'PUBLISHED',
      joinMode: over.joinMode ?? 'INSTANT', capacity: over.capacity === undefined ? 10 : over.capacity, startsAt: new Date(Date.now() + 10 * DAY),
    },
  });
const join = (slug: string, token: string) => api.request('POST', `/community/activities/${slug}/join`, { token, body: {} });
const leave = (slug: string, token: string) => api.request('POST', `/community/activities/${slug}/leave`, { token, body: {} });
const placesAgree = async (activityId: string) => {
  const [row, approved] = await Promise.all([
    prisma.activity.findUniqueOrThrow({ where: { id: activityId } }),
    prisma.activityParticipant.count({ where: { activityId, status: 'APPROVED' } }),
  ]);
  assert.equal(row.spotsTaken, approved, `places used ${row.spotsTaken}, people approved ${approved}`);
  return approved;
};
/**
 * PostgreSQL (production) must answer every simultaneous request. SQLite, the
 * test-only database, lets one writer through at a time and may answer some of
 * them "busy, try again" (503), as in the earlier ticket race tests; the counts
 * must still be right.
 */
const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '');
const ok = (answers: { status: number; body: any }[]) =>
  assert.ok(answers.every((a) => a.status < 300 || (!isPostgres && a.status === 503)), JSON.stringify(answers.map((a) => [a.status, a.body])));

describe('activities', () => {
  test('one member tapping Join six times at once takes one place', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const on = await activity();
      const member = await api.register('r5tap');
      ok(await Promise.all(Array.from({ length: 6 }, () => join(on.slug, member.token))));
      // A seventh tap afterwards (a retry) changes nothing.
      assert.equal((await join(on.slug, member.token)).body.status, 'APPROVED');
      assert.equal(await placesAgree(on.id), 1);
      // The member is told once that they joined.
      assert.equal(await prisma.memberActivity.count({ where: { userId: member.id, subjectId: on.id, action: 'ACTIVITY_REGISTERED' } }), 1);
    }
  });

  test('one request approved five times at once takes one place and sends one message', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const on = await activity({ joinMode: 'APPROVAL' });
      const member = await api.register('r5tap');
      assert.equal((await join(on.slug, member.token)).status, 201);
      const row = await prisma.activityParticipant.findFirstOrThrow({ where: { activityId: on.id, userId: member.id } });
      const approve = () => api.request('POST', `/cc/participants/${row.id}`, { token: owner, body: { status: 'APPROVED' } });
      ok(await Promise.all(Array.from({ length: 5 }, approve)));
      // One more approval afterwards (a retry) changes nothing.
      assert.equal((await approve()).status, 200);
      assert.equal(await placesAgree(on.id), 1);
      assert.equal(await prisma.notification.count({ where: { userId: member.id, body: { contains: 'approved' } } }), 1);
    }
  });

  test('three joins and one leave leave no place used', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const on = await activity();
      const member = await api.register('r5tap');
      ok(await Promise.all([join(on.slug, member.token), join(on.slug, member.token), join(on.slug, member.token)]));
      assert.equal((await join(on.slug, member.token)).body.status, 'APPROVED');
      ok([await leave(on.slug, member.token)]);
      assert.equal(await placesAgree(on.id), 0);
    }
  });

  test('leaving twice at once gives one place back', async () => {
    const on = await activity();
    const [a, b] = await Promise.all([api.register('r5tap'), api.register('r5tap')]);
    ok(await Promise.all([join(on.slug, a.token), join(on.slug, b.token)]));
    for (const m of [a, b]) assert.equal((await join(on.slug, m.token)).body.status, 'APPROVED');
    ok(await Promise.all([leave(on.slug, a.token), leave(on.slug, a.token)]));
    ok([await leave(on.slug, a.token)]);
    assert.equal(await placesAgree(on.id), 1);
  });

  test('the last place still goes to one person, and the other waits', async () => {
    const on = await activity({ capacity: 1 });
    const [a, b] = await Promise.all([api.register('r5tap'), api.register('r5tap')]);
    ok(await Promise.all([join(on.slug, a.token), join(on.slug, b.token)]));
    // Asking again tells each where they stand, and changes nothing.
    const now = [await join(on.slug, a.token), await join(on.slug, b.token)];
    assert.equal(await placesAgree(on.id), 1);
    assert.deepEqual(now.map((r) => r.body.status).sort(), ['APPROVED', 'WAITLIST']);
  });
});

describe('trips', () => {
  test('one member applying four times at once for one departure gets one application', async () => {
    const departure = await openDeparture('arusha-escape', 8);
    const member = await api.register('r5tap');
    const before = departure.seatsBooked;
    try {
      const apply = () => api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: departure.id, travellers: [{ fullName: 'Repair Five Traveller' }], contactPhone: '+255 700 333 444' } });
      const answers = [...(await Promise.all(Array.from({ length: 4 }, apply))), await apply()];
      assert.equal(answers.filter((a) => a.status === 201).length, 1, JSON.stringify(answers.map((a) => a.status)));
      assert.ok(answers.filter((a) => a.status !== 201).every((a) => (a.status === 409 && a.body.error?.code === 'already_applied') || (!isPostgres && a.status === 503)), JSON.stringify(answers.map((a) => a.body)));
      const bookings = await prisma.booking.count({ where: { userId: member.id, tripDateId: departure.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } } });
      const after = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;
      assert.deepEqual([bookings, after - before], [1, 1]);
    } finally {
      // Give the places back so later tests keep room on this departure.
      await prisma.booking.updateMany({ where: { userId: member.id, tripDateId: departure.id }, data: { status: 'CANCELLED' } });
      await prisma.tripDate.update({ where: { id: departure.id }, data: { seatsBooked: before } });
    }
  });
});
