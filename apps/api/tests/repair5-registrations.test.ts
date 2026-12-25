import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * Repair 5, J-8: one person cannot register for a free event again and again.
 * Audit evidence: a second registration succeeded and produced a second pass.
 * Owner decision 7: signed-in members only; guests are unchanged.
 */
let api: Api;
const stamp = Date.now().toString(36);
let n = 0;
const uid = () => `${stamp}${++n}`;
const DAY = 86_400_000;
const isPostgres = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '');

before(async () => { api = await startApi(); });
after(async () => api.close());

const event = (price = 0) => {
  const start = new Date(Date.now() + 20 * DAY);
  return prisma.event.create({
    data: {
      slug: `r5-j8-${uid()}`, title: `Repair 5 event ${uid()}`, description: 'Repair 5 J-8', startsAt: start, endsAt: new Date(start.getTime() + 3 * 3_600_000),
      status: 'PUBLISHED', joinMode: 'INSTANT', verification: 'QR',
      tickets: { create: { name: 'Standard', price, currency: 'TZS', capacity: 50 } },
    },
    include: { tickets: true },
  });
};
const register = (slug: string, ticketId: string, token: string | null, phone = '+255 700 111 222') =>
  api.request('POST', `/community/events/${slug}/register`, { token, body: { ticketId, quantity: 1, name: 'Sample Buyer', phone } });
const live = (eventId: string, userId: string) => prisma.eventRegistration.count({ where: { eventId, userId, status: { not: 'CANCELLED' } } });

describe('repeat registrations for free events', () => {
  test('a member registering twice gets the same registration back, and one place is used', async () => {
    const ev = await event();
    const m = await api.register('r5reg');
    const first = await register(ev.slug, ev.tickets[0]!.id, m.token);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const activity = await prisma.memberActivity.count({ where: { userId: m.id, action: 'EVENT_REGISTERED' } });
    const again = await register(ev.slug, ev.tickets[0]!.id, m.token);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.reference, first.body.reference);
    assert.equal(again.body.status, 'CONFIRMED');
    assert.equal(again.body.alreadyRegistered, true);
    assert.equal(await live(ev.id, m.id), 1);
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ev.tickets[0]!.id } })).sold, 1);
    assert.equal(await prisma.memberActivity.count({ where: { userId: m.id, action: 'EVENT_REGISTERED' } }), activity);
    // One pass, not two.
    const passes = await api.request('GET', '/passes/mine', { token: m.token });
    assert.equal(passes.status, 200);
    assert.equal((passes.body.items as { title?: string; listingType?: string }[]).filter((p) => p.listingType === 'EVENT' && p.title === ev.title).length, 1);
  });

  test('a member tapping Register five times at once gets one registration', async () => {
    const ev = await event();
    const m = await api.register('r5reg');
    const answers = await Promise.all(Array.from({ length: 5 }, () => register(ev.slug, ev.tickets[0]!.id, m.token)));
    assert.ok(answers.every((a) => [200, 201].includes(a.status) || (!isPostgres && a.status === 503)), JSON.stringify(answers.map((a) => a.status)));
    assert.equal(await live(ev.id, m.id), 1);
    const references = new Set(answers.filter((a) => a.status < 300).map((a) => a.body.reference));
    assert.equal(references.size, 1);
    // One place used, not five.
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ev.tickets[0]!.id } })).sold, 1);
  });

  test('guests are unchanged: the same phone can register twice (owner decision 7)', async () => {
    const ev = await event();
    const a = await register(ev.slug, ev.tickets[0]!.id, null, '+255 700 333 444');
    const b = await register(ev.slug, ev.tickets[0]!.id, null, '+255 700 333 444');
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.notEqual(a.body.reference, b.body.reference);
  });

  test('a cancelled registration does not block registering again', async () => {
    const ev = await event();
    const m = await api.register('r5reg');
    const first = await register(ev.slug, ev.tickets[0]!.id, m.token);
    await prisma.eventRegistration.updateMany({ where: { reference: first.body.reference }, data: { status: 'CANCELLED' } });
    const again = await register(ev.slug, ev.tickets[0]!.id, m.token);
    assert.equal(again.status, 201);
    assert.notEqual(again.body.reference, first.body.reference);
  });

  test('paid tickets keep their existing rule: one unpaid hold per person', async () => {
    const ev = await event(10_000);
    const m = await api.register('r5reg');
    assert.equal((await register(ev.slug, ev.tickets[0]!.id, m.token)).status, 201);
    const second = await register(ev.slug, ev.tickets[0]!.id, m.token);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'pending_hold');
  });
});

/**
 * Repair 5 verification: registration retries a busy database, as the other booking paths do.
 * The database is made busy on purpose: each registration attempt does all its writes and is then
 * failed with the error a busy database gives, so the attempt is rolled back as a real one would be.
 */
describe('registering while the database is busy', () => {
  // Fails the first `times` registration attempts after their writes; counts every attempt.
  const busyFor = (times: number) => {
    const client = prisma as unknown as { $transaction: (work: unknown, options?: unknown) => Promise<unknown> };
    // The real transaction function, read before the busy one is put in its place.
    const run = client.$transaction;
    const state = { attempts: 0 };
    client.$transaction = (work: unknown, options?: unknown) => {
      if (typeof work !== 'function') return run(work, options);
      return run(async (tx: unknown) => {
        const result = await (work as (tx: unknown) => Promise<unknown>)(tx);
        const made = result as { reference?: unknown; repeated?: unknown } | null;
        if (made && typeof made.reference === 'string' && made.reference.startsWith('EVT-') && !made.repeated) {
          state.attempts += 1;
          if (state.attempts <= times) throw Object.assign(new Error('Transaction API error: Transaction already closed (made busy by the test)'), { code: 'P2028' });
        }
        return result;
      }, options);
    };
    // Removing the replacement brings the client's own $transaction back.
    let restored = false;
    return { state, restore: () => { if (!restored) { restored = true; delete (client as Partial<typeof client>).$transaction; } } };
  };
  const sold = async (ticketId: string) => (await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticketId } })).sold;

  test('two busy attempts, then the third registers once and uses one place', async (t) => {
    const ev = await event();
    const m = await api.register('r5reg');
    const busy = busyFor(2);
    t.after(busy.restore);
    const answer = await register(ev.slug, ev.tickets[0]!.id, m.token);
    busy.restore();
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.equal(busy.state.attempts, 3);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: ev.id } }), 1);
    assert.equal(await sold(ev.tickets[0]!.id), 1);
  });

  test('when every attempt finds the database busy, a clear try-again answer and nothing kept', async (t) => {
    const ev = await event();
    const m = await api.register('r5reg');
    const busy = busyFor(Number.POSITIVE_INFINITY);
    t.after(busy.restore);
    const answer = await register(ev.slug, ev.tickets[0]!.id, m.token);
    busy.restore();
    assert.equal(answer.status, 503, JSON.stringify(answer.body));
    assert.equal(answer.body.error.code, 'database_busy');
    assert.match(answer.body.error.message, /try again/i);
    // Retried before giving up, and every attempt rolled back: no registration, no place used.
    assert.equal(busy.state.attempts, 4);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: ev.id } }), 0);
    assert.equal(await sold(ev.tickets[0]!.id), 0);
    // The member can register normally afterwards.
    const later = await register(ev.slug, ev.tickets[0]!.id, m.token);
    assert.equal(later.status, 201);
    assert.equal(await sold(ev.tickets[0]!.id), 1);
  });
});
