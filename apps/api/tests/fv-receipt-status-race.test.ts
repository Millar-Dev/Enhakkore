/**
 * Final verification, money F4: a receipt sent while the booking is being withdrawn or
 * cancelled overwrote the booking's CANCELLED payment status with RECEIPT_SUBMITTED.
 * The receipt itself is kept (a record of what the traveller sent); the booking's
 * status is changed only while the booking is still open.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
let tripId = '';
before(async () => {
  api = await startApi();
  tripId = (await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } })).id;
});
after(async () => api.close());

describe('receipt sent while the booking closes', () => {
  test('a booking cancelled at that moment keeps its CANCELLED payment status', async () => {
    const start = new Date(Date.now() + (90 + Math.floor(Math.random() * 200)) * 86_400_000);
    const dep = await prisma.tripDate.create({ data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
    const member = await api.register('fvrace');
    const applied = await api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: dep.id, travellers: [{ fullName: 'FV Race Traveller' }], contactPhone: '+255 700 333 555' } });
    assert.equal(applied.status, 201, JSON.stringify(applied.body));
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: applied.body.reference } });

    // The cancellation lands just after the receipt row is written (same process, same client).
    const delegate = prisma.paymentReceipt as unknown as { create: (...a: unknown[]) => Promise<unknown> };
    const realCreate = delegate.create.bind(delegate);
    delegate.create = async (...args: unknown[]) => {
      const row = await realCreate(...args);
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Withdrawn by the applicant', paymentStatus: 'CANCELLED' } });
      return row;
    };
    try {
      const sent = await api.request('POST', `/community/applications/${booking.reference}/receipts`, { token: member.token, body: { amount: 1000, methodName: 'M-Pesa', transactionRef: `FVRACE${Date.now()}`, acceptedTerms: true } });
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
    } finally {
      delegate.create = realCreate;
    }
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(after.status, 'CANCELLED');
    assert.equal(after.paymentStatus, 'CANCELLED');
    assert.equal(await prisma.paymentReceipt.count({ where: { bookingId: booking.id } }), 1, 'the receipt is kept as a record');
  });
});
