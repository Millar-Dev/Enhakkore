import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * Repair 5, P-5: paid event tickets are no longer lost silently.
 * Audit evidence: the reply to a paid registration had no deadline; after 31
 * minutes the hold was cancelled with no notification; the payment details
 * were not on the event page after the reply.
 * Owner decisions: the existing 30-minute hold; no "I have paid" step; the
 * approved English wording for the notification.
 */
let api: Api;
const stamp = Date.now().toString(36);
let n = 0;
const uid = () => `${stamp}${++n}`;
const DAY = 86_400_000;
const MINUTE = 60_000;
const WORDING = (title: string) => `Your ticket hold for ${title} ended because payment was not received within 30 minutes. The ticket has been released.`;

before(async () => { api = await startApi(); });
after(async () => api.close());

const event = () => {
  const start = new Date(Date.now() + 20 * DAY);
  return prisma.event.create({
    data: {
      slug: `r5-p5-${uid()}`, title: `Repair 5 paid event ${uid()}`, description: 'Repair 5 P-5', startsAt: start, endsAt: new Date(start.getTime() + 3 * 3_600_000),
      status: 'PUBLISHED', joinMode: 'INSTANT', timezone: 'Africa/Dar_es_Salaam', paymentInstructions: 'Pay to the event number and keep the receipt.',
      tickets: { create: { name: 'Standard', price: 10_000, currency: 'TZS', capacity: 10 } },
    },
    include: { tickets: true },
  });
};
const register = (slug: string, ticketId: string, token: string, phone: string) =>
  api.request('POST', `/community/events/${slug}/register`, { token, body: { ticketId, quantity: 1, name: 'Sample Buyer', phone } });
const phone = () => `+2557${String(Math.floor(Math.random() * 90_000_000) + 10_000_000)}`;
/** Moves a hold's start back, as if the buyer registered that many minutes ago. */
const age = (reference: string, minutes: number) => prisma.eventRegistration.updateMany({ where: { reference }, data: { createdAt: new Date(Date.now() - minutes * MINUTE) } });
const told = (userId: string, title: string) => prisma.notification.count({ where: { userId, body: WORDING(title) } });
const holds = () => import('../src/services/eventHolds');

describe('paid ticket holds: deadline, payment details, on-time expiry, one notification', () => {
  test('the registration reply says when the hold ends, in the event time zone, with the payment details', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const before = Date.now();
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'PENDING_PAYMENT');
    const ends = new Date(r.body.holdExpiresAt).getTime();
    assert.ok(Math.abs(ends - (before + 30 * MINUTE)) < 15_000, `ends ${r.body.holdExpiresAt}`);
    assert.equal(r.body.timezone, 'Africa/Dar_es_Salaam');
    assert.equal(r.body.paymentInstructions, 'Pay to the event number and keep the receipt.');
    assert.ok(Array.isArray(r.body.paymentMethods));
  });

  test('the event page keeps the deadline and the payment details for the member who owes', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    const page = await api.request('GET', `/public/events/${ev.slug}`, { token: m.token });
    assert.equal(page.status, 200);
    const reg = page.body.viewer.registration;
    assert.equal(reg.reference, r.body.reference);
    assert.equal(reg.holdExpiresAt, r.body.holdExpiresAt);
    assert.equal(reg.paymentInstructions, 'Pay to the event number and keep the receipt.');
    assert.ok(Array.isArray(reg.paymentMethods));
    // Someone else sees no payment details of this member.
    const other = await api.register('r5hold');
    assert.equal((await api.request('GET', `/public/events/${ev.slug}`, { token: other.token })).body.viewer.registration, null);
  });

  test('a part-paid hold never lapses, so it shows no deadline', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    await prisma.eventRegistration.updateMany({ where: { reference: r.body.reference }, data: { amountPaid: 1_000 } });
    const reg = (await api.request('GET', `/public/events/${ev.slug}`, { token: m.token })).body.viewer.registration;
    assert.equal(reg.holdExpiresAt, null);
  });

  test('the timed job ends a lapsed hold on time, gives the ticket back and tells the buyer once', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    await age(r.body.reference, 31);
    const { runHoldExpiry } = await holds();
    await runHoldExpiry();
    const row = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: r.body.reference } });
    assert.equal(row.status, 'CANCELLED');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ev.tickets[0]!.id } })).sold, 0);
    assert.equal(await told(m.id, ev.title), 1);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: m.id, body: WORDING(ev.title) } });
    assert.equal(note.link, `/events/${ev.slug}`);
    // Running again, or reading the event, tells nobody a second time.
    await runHoldExpiry();
    await api.request('GET', `/public/events/${ev.slug}`, { token: m.token });
    assert.equal(await told(m.id, ev.title), 1);
  });

  test('a hold released while someone else registers is told by the next run, once', async () => {
    const ev = await event();
    const [a, b] = [await api.register('r5hold'), await api.register('r5hold')];
    const r = await register(ev.slug, ev.tickets[0]!.id, a.token, phone());
    await age(r.body.reference, 31);
    // B's registration releases A's lapsed hold inside its own transaction: nothing is sent from there.
    assert.equal((await register(ev.slug, ev.tickets[0]!.id, b.token, phone())).status, 201);
    assert.equal((await prisma.eventRegistration.findFirstOrThrow({ where: { reference: r.body.reference } })).status, 'CANCELLED');
    assert.equal(await told(a.id, ev.title), 0);
    const { runHoldExpiry } = await holds();
    await runHoldExpiry();
    await runHoldExpiry();
    assert.equal(await told(a.id, ev.title), 1);
  });

  test('a hold released when the event page is read tells the buyer at once', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    await age(r.body.reference, 31);
    await api.request('GET', `/public/events/${ev.slug}`);
    assert.equal(await told(m.id, ev.title), 1);
  });

  test('the scheduler wakes when the next hold lapses, not before', async () => {
    const ev = await event();
    const m = await api.register('r5hold');
    const r = await register(ev.slug, ev.tickets[0]!.id, m.token, phone());
    const { nextHoldDue } = await holds();
    const due = await nextHoldDue();
    assert.ok(due, 'a live hold is waiting');
    assert.ok(due!.getTime() <= new Date(r.body.holdExpiresAt).getTime());
  });
});
