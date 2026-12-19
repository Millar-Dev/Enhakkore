import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi } from './helpers';

/**
 * P-4: seat release race (final security audit 2, area 1 §3.3).
 *
 * Releasing seats (a traveller cancelling, the team declining or cancelling an
 * application) used to read the departure's seat counter and then write back an
 * absolute "old − travellers". On PostgreSQL READ COMMITTED, a seat claim that
 * committed between that read and that write was overwritten, so the counter
 * fell below the seats really held and later claims could oversell. Two
 * releases racing each other could also both subtract from the same stale
 * value (one decrement lost), leaving seats blocked for ever.
 *
 * These tests drive the real HTTP routes concurrently. Every request runs on
 * its own pooled database connection (separate PostgreSQL backends), exactly
 * like several members and staff acting at once. After every round:
 *
 *     seatsBooked == Σ travellers of live bookings  (APPLIED, PENDING_PAYMENT, CONFIRMED, COMPLETED)
 *     Σ live travellers ≤ capacity
 *
 * Run on SQLite (writer lock serialises: proves correctness) and on PostgreSQL 16
 * (real concurrency: proves the race is closed).
 */

const LIVE = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED'];
const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '');
const ROUNDS = Number(process.env.P1_SEAT_ROUNDS ?? (isPostgres ? 12 : 3));

let api: Api;
let owner: string;
let tripId: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  const trip = await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } });
  tripId = trip.id;
});
after(async () => {
  await api.close();
});

/** A brand-new departure of the Arusha trip, so counts start from a known zero. */
async function freshDeparture(capacity: number) {
  const start = new Date(Date.now() + (40 + Math.floor(Math.random() * 300)) * 86_400_000);
  return prisma.tripDate.create({
    data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity, seatsBooked: 0, status: 'OPEN' },
  });
}

const apply = (token: string, departureId: string, travellers = 1) =>
  api.request('POST', '/community/trips/apply', {
    token,
    body: { departureId, travellers: Array.from({ length: travellers }, (_, i) => ({ fullName: `P1 Seat Traveller ${i}` })), contactPhone: '+255 700 333 444' },
  });

async function invariant(departureId: string) {
  const dep = await prisma.tripDate.findUniqueOrThrow({ where: { id: departureId } });
  const held = await prisma.booking.aggregate({ where: { tripDateId: departureId, status: { in: LIVE } }, _sum: { travellers: true } });
  return { seatsBooked: dep.seatsBooked, live: held._sum.travellers ?? 0, capacity: dep.capacity, status: dep.status };
}

/** Members are reused across rounds (one live application per member per departure). */
let pool: { token: string; id: string }[] = [];
async function members(n: number) {
  while (pool.length < n) {
    const batch = await Promise.all(Array.from({ length: Math.min(8, n - pool.length) }, (_, i) => api.register(`p1seat${i}`)));
    pool = pool.concat(batch);
  }
  return pool.slice(0, n);
}

describe('P-4: seat release race', () => {
  test(`concurrent claims + cancels + declines + withdrawals on one departure keep seatsBooked == Σ live ≤ capacity (${ROUNDS} rounds, ${isPostgres ? 'PostgreSQL' : 'SQLite'})`, async () => {
    const people = await members(22);
    const drift: string[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      const capacity = 10;
      const dep = await freshDeparture(capacity);
      // 8 seats held by 8 applicants (sequential, so this part is deterministic).
      const holders = people.slice(0, 8);
      const refs: string[] = [];
      for (const m of holders) {
        const r = await apply(m.token, dep.id);
        assert.equal(r.status, 201, JSON.stringify(r.body));
        refs.push(r.body.reference);
      }
      const ids = await Promise.all(refs.map(async (reference) => (await prisma.booking.findUniqueOrThrow({ where: { reference } })).id));
      // Two of them approved (PENDING_PAYMENT) so declines and cancels cover both states.
      for (const id of ids.slice(2, 4)) {
        const r = await api.request('POST', `/cc/applications/${id}/decision`, { token: owner, body: { action: 'approve' } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
      }
      const claimers = people.slice(8, 22);

      // Everything at once: 6 releases by three different routes and 14 new claims.
      const ops: Promise<{ status: number; body: any }>[] = [
        // releaseBooking (member cancel route)
        api.request('POST', `/bookings/${refs[0]}/cancel`, { token: holders[0]!.token, body: { reason: 'race' } }),
        api.request('POST', `/bookings/${refs[1]}/cancel`, { token: holders[1]!.token, body: { reason: 'race' } }),
        // releaseSeats (team decline / cancel)
        api.request('POST', `/cc/applications/${ids[2]}/decision`, { token: owner, body: { action: 'decline', reason: 'race' } }),
        api.request('POST', `/cc/applications/${ids[3]}/decision`, { token: owner, body: { action: 'cancel', reason: 'race' } }),
        api.request('POST', `/cc/applications/${ids[4]}/decision`, { token: owner, body: { action: 'decline', reason: 'race' } }),
        // member withdrawal (already atomic before this fix)
        api.request('POST', `/community/applications/${refs[5]}/withdraw`, { token: holders[5]!.token }),
        ...claimers.map((m) => apply(m.token, dep.id)),
      ];
      const results = await Promise.all(ops);
      for (const r of results) assert.ok([200, 201, 409, 503].includes(r.status), `unexpected ${r.status} ${JSON.stringify(r.body)}`);

      const mid = await invariant(dep.id);
      // Then fill whatever the counter says is left, one by one, until refused.
      for (const m of people) {
        const again = await apply(m.token, dep.id);
        if (again.status === 201 || again.body?.error?.code === 'already_applied') continue;
        break;
      }
      const end = await invariant(dep.id);
      const statuses = results.map((r) => r.status).join(',');
      if (mid.seatsBooked !== mid.live || end.seatsBooked !== end.live || end.live > capacity) {
        drift.push(`round ${round}: after race seatsBooked=${mid.seatsBooked} live=${mid.live}; after refill seatsBooked=${end.seatsBooked} live=${end.live} capacity=${capacity} [${statuses}]`);
      }
      console.log(`[p1-seat-race] round ${round}: race seatsBooked=${mid.seatsBooked}/live=${mid.live}; refill seatsBooked=${end.seatsBooked}/live=${end.live}/cap=${capacity} status=${end.status} [${statuses}]`);
      // Free the members for the next round.
      await prisma.booking.updateMany({ where: { tripDateId: dep.id, status: { in: LIVE } }, data: { status: 'CANCELLED' } });
      await prisma.tripDate.update({ where: { id: dep.id }, data: { status: 'CLOSED', seatsBooked: 0 } });
    }
    assert.deepEqual(drift, [], `seat counter drifted from the live bookings:\n${drift.join('\n')}`);
  });

  test('two staff declining and cancelling the same application at once release its seats exactly once', async () => {
    const [m1, m2] = await members(2);
    const dep = await freshDeparture(6);
    const a = await apply(m1!.token, dep.id, 2);
    const b = await apply(m2!.token, dep.id, 3);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    const idA = (await prisma.booking.findUniqueOrThrow({ where: { reference: a.body.reference } })).id;
    const results = await Promise.all([
      api.request('POST', `/cc/applications/${idA}/decision`, { token: owner, body: { action: 'decline' } }),
      api.request('POST', `/cc/applications/${idA}/decision`, { token: owner, body: { action: 'cancel' } }),
      api.request('POST', `/bookings/${a.body.reference}/cancel`, { token: m1!.token, body: {} }),
      api.request('POST', `/community/applications/${a.body.reference}/withdraw`, { token: m1!.token }),
    ]);
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => `${r.status}`).join(','));
    const inv = await invariant(dep.id);
    assert.equal(inv.seatsBooked, 3);
    assert.equal(inv.live, 3);
    assert.equal(inv.status, 'OPEN');
    await prisma.booking.updateMany({ where: { tripDateId: dep.id, status: { in: LIVE } }, data: { status: 'CANCELLED' } });
  });

  test('a counter that is already too low is repaired from the live bookings, never pushed negative', async () => {
    const [m1, m2] = await members(2);
    const dep = await freshDeparture(5);
    const a = await apply(m1!.token, dep.id, 3);
    const b = await apply(m2!.token, dep.id, 1);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    // Simulate a counter damaged earlier (e.g. by the old lost-update bug): 1 instead of 4.
    await prisma.tripDate.update({ where: { id: dep.id }, data: { seatsBooked: 1 } });
    const idA = (await prisma.booking.findUniqueOrThrow({ where: { reference: a.body.reference } })).id;
    const r = await api.request('POST', `/cc/applications/${idA}/decision`, { token: owner, body: { action: 'decline' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const inv = await invariant(dep.id);
    assert.equal(inv.seatsBooked, 1, 'recounted to the one seat still held, not 1 − 3 clamped to 0');
    assert.equal(inv.live, 1);
    // Same through the member-cancel route (releaseBooking): counter 0, booking of 1 → recount 0.
    await prisma.tripDate.update({ where: { id: dep.id }, data: { seatsBooked: 0 } });
    const c = await api.request('POST', `/bookings/${b.body.reference}/cancel`, { token: m2!.token, body: {} });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const inv2 = await invariant(dep.id);
    assert.equal(inv2.seatsBooked, 0);
    assert.equal(inv2.live, 0);
  });

  test('legitimate flow: releasing seats on a FULL departure reopens it; a CLOSED departure stays closed', async () => {
    const [m1, m2] = await members(2);
    const dep = await freshDeparture(3);
    const a = await apply(m1!.token, dep.id, 2);
    const b = await apply(m2!.token, dep.id, 1);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.equal((await invariant(dep.id)).status, 'FULL');
    const idA = (await prisma.booking.findUniqueOrThrow({ where: { reference: a.body.reference } })).id;
    const d = await api.request('POST', `/cc/applications/${idA}/decision`, { token: owner, body: { action: 'decline' } });
    assert.equal(d.status, 200);
    const inv = await invariant(dep.id);
    assert.equal(inv.seatsBooked, 1);
    assert.notEqual(inv.status, 'FULL');
    await prisma.tripDate.update({ where: { id: dep.id }, data: { status: 'CLOSED' } });
    const c = await api.request('POST', `/bookings/${b.body.reference}/cancel`, { token: m2!.token, body: {} });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const inv2 = await invariant(dep.id);
    assert.equal(inv2.seatsBooked, 0);
    assert.equal(inv2.status, 'CLOSED');
  });
});
