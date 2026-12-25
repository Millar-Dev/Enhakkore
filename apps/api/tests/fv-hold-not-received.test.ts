/**
 * Final verification, money F2: when finance marks a recorded part-payment as "not
 * received", the ticket's amount paid goes back to 0. The 30-minute hold job used to
 * treat it as a never-paid hold and cancel it within a minute, giving the tickets away
 * and telling the buyer payment was "not received within 30 minutes". The route itself
 * says people decide what happens next, so the job now leaves such a registration alone.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
const stamp = Date.now().toString(36);
let n = 0;
const uid = () => `${stamp}${++n}`;
const DAY = 86_400_000;
before(async () => { api = await startApi(); });
after(async () => api.close());

async function agedHold() {
  const start = new Date(Date.now() + 20 * DAY);
  const ev = await prisma.event.create({
    data: {
      slug: `fv-hold-${uid()}`, title: `FV hold ${uid()}`, description: 'FV', startsAt: start, endsAt: new Date(start.getTime() + 3_600_000),
      status: 'PUBLISHED', joinMode: 'INSTANT', timezone: 'Africa/Dar_es_Salaam',
      tickets: { create: { name: 'Standard', price: 10_000, currency: 'TZS', capacity: 10 } },
    },
    include: { tickets: true },
  });
  const m = await api.register('fvhold');
  const r = await api.request('POST', `/community/events/${ev.slug}/register`, { token: m.token, body: { ticketId: ev.tickets[0]!.id, quantity: 1, name: 'Sample Buyer', phone: `+2557${String(10_000_000 + n * 7919).slice(0, 8)}` } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const reg = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: r.body.reference } });
  await prisma.eventRegistration.update({ where: { id: reg.id }, data: { createdAt: new Date(Date.now() - 40 * 60_000) } });
  return { reg, ticketId: ev.tickets[0]!.id };
}

describe('a payment marked "not received" is not cancelled by the hold timer', () => {
  test('the job leaves it waiting for the team, and still releases a plain unpaid hold', async () => {
    const taken = await agedHold();
    // The part-payment that was recorded and then marked not received: amount paid is back at 0.
    await prisma.financeTransaction.create({ data: { type: 'INCOME', date: new Date(), amount: 4_000, currency: 'TZS', category: 'Event tickets', registrationId: taken.reg.id, status: 'CANCELLED', rejectReason: 'Not received' } });
    const plain = await agedHold();

    const { runHoldExpiry } = await import('../src/services/eventHolds');
    await runHoldExpiry();

    const kept = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: taken.reg.id } });
    assert.equal(kept.status, 'PENDING_PAYMENT');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: taken.ticketId } })).sold, 1);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: plain.reg.id } })).status, 'CANCELLED');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: plain.ticketId } })).sold, 0);
  });
});
