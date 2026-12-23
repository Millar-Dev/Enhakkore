import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { type Desk, WHY, assertBooksAgree, audits, codes, figures, fresh, lines, notices, openDesk } from './moneyOwed';

/** Cancelling a whole departure (P-11) and taking one traveller off a booking (P-22), with the money that follows. */

let desk: Desk;
before(async () => {
  desk = await openDesk();
});
after(async () => {
  try {
    await assertBooksAgree();
  } finally {
    await desk.api.close();
  }
});

const REASON = 'The sample road to the park is closed by floods';
const cancel = (staff: { token: string }, id: string, body: Record<string, unknown>) => desk.api.request('POST', `/cc/departures/${id}/cancel`, { token: staff.token, body: { reason: REASON, confirm: true, ...body } });

describe('cancel this departure', () => {
  test('asks for permission, a reason, a confirmation and the number of bookings seen; nothing changes without', async () => {
    const date = await desk.departure();
    await desk.apply(date.id);
    const few = await desk.staffWith('owed-nocancel', ['bookings.view', 'bookings.edit', 'trips.view']);
    assert.equal((await cancel(few, date.id, { bookings: 1 })).status, 403);
    for (const bad of [{ bookings: 1, reason: 'short' }, { bookings: 1, confirm: false }, {}]) assert.equal((await cancel(desk.ann, date.id, bad)).status, 422, JSON.stringify(bad));
    assert.equal((await cancel(desk.ann, date.id, { bookings: 0 })).body.error.code, 'departure_changed');
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).status, 'OPEN');
    const past = await desk.departure({ startsIn: -20 });
    assert.equal((await cancel(desk.ann, past.id, { bookings: 0 })).body.error.code, 'departure_past');
  });

  test('closes every open booking with what each one holds owed back, tells everyone once, and can be repeated safely', async () => {
    const date = await desk.departure({ deposit: 20_000 });
    const [paid, part, unpaid, gone] = [await desk.apply(date.id, 2), await desk.apply(date.id), await desk.apply(date.id), await desk.apply(date.id)];
    await desk.pay(desk.ann, paid.booking.id, 200_000);
    await desk.pay(desk.ann, part.booking.id, 20_000);
    await desk.pay(desk.ann, gone.booking.id, 100_000);
    await desk.decide(desk.ann, gone.booking.id, 'cancel');

    const before = await desk.api.request('GET', `/cc/departures/${date.id}/cancellation`, { token: desk.ann.token });
    assert.deepEqual(before.body.summary, { bookings: 3, people: 4, confirmed: 2, withMoney: 2, owedBack: { TZS: 220_000 } });
    const r = await cancel(desk.ann, date.id, { bookings: 3 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { cancelled: 3, owedBack: { TZS: 220_000 }, failed: [] });

    const departure = await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } });
    assert.deepEqual([departure.status, departure.seatsBooked], ['CLOSED', 0]);
    assert.deepEqual([(await figures(paid.booking.id)).due, (await figures(part.booking.id)).due, (await figures(unpaid.booking.id)).due, (await figures(gone.booking.id)).due], [200_000, 20_000, 0, 100_000]);
    assert.equal((await fresh(paid.booking.id)).refundDue!.entries[0]!.cause, 'DEPARTURE_CANCELLED');
    for (const { booking } of [paid, part, unpaid]) {
      assert.equal((await fresh(booking.id)).status, 'CANCELLED');
      const told = (await notices(booking.userId)).filter((row) => row.title.startsWith('Departure cancelled'));
      assert.equal(told.length, 1);
      assert.ok(told[0]!.body.startsWith(REASON));
      assert.ok((await audits(booking.id)).some((row) => row.actorId === desk.ann.id && /because its departure was cancelled/.test(row.summary)));
    }
    assert.equal((await notices(gone.booking.userId)).filter((row) => row.title.startsWith('Departure cancelled')).length, 0);
    const entry = (await audits(date.id)).at(-1)!;
    assert.deepEqual([entry.actorId, JSON.parse(entry.after!).reason], [desk.ann.id, REASON]);
    assert.equal((await lines(paid.booking.id)).length, 0, 'no refund is recorded by itself');

    const member = await desk.api.register('owed');
    const late = await desk.api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: date.id, travellers: [{ fullName: 'Sample Late' }], contactPhone: '+255 700 333 888' } });
    assert.equal(late.status, 422, 'nobody can join it any more');
    const again = await cancel(desk.ben, date.id, { bookings: 0 });
    assert.deepEqual(again.body, { cancelled: 0, owedBack: {}, failed: [] });
    assert.equal((await figures(paid.booking.id)).due, 200_000);
  });

  test('two people cancelling at once, while others apply and withdraw: nobody is left on it, every debt is there once', async () => {
    const date = await desk.departure();
    const on = [await desk.apply(date.id), await desk.apply(date.id), await desk.apply(date.id)];
    for (const { booking } of on) await desk.pay(desk.ann, booking.id, 50_000);
    const late = [await desk.api.register('owed'), await desk.api.register('owed')];
    const answers = await Promise.all([
      cancel(desk.ann, date.id, { bookings: 3 }),
      cancel(desk.ben, date.id, { bookings: 3 }),
      desk.api.request('POST', `/community/applications/${on[0]!.booking.reference}/withdraw`, { token: on[0]!.member.token }),
      ...late.map((member) => desk.api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: date.id, travellers: [{ fullName: 'Sample Late' }], contactPhone: '+255 700 333 888' } })),
    ]);
    assert.ok(answers.slice(0, 3).every((r) => r.status < 500), answers.map((r) => r.status).join());
    // A busy moment answers an application "try again" (503), as before; never half an application.
    assert.ok(answers.slice(3).every((r) => r.status < 500 || r.body.error.code === 'database_busy'), answers.map((r) => r.status).join());
    // A refusal ("it changed, check again") is a fair answer to a race; then the same button finishes it.
    const left = (await desk.api.request('GET', `/cc/departures/${date.id}/cancellation`, { token: desk.ann.token })).body.summary.bookings;
    assert.equal((await cancel(desk.ann, date.id, { bookings: left })).status, 200);
    assert.equal(await prisma.booking.count({ where: { tripDateId: date.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED'] } } }), 0);
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: date.id } })).seatsBooked, 0);
    for (const { booking } of on) assert.deepEqual([(await figures(booking.id)).due, (await fresh(booking.id)).refundDue!.entries.length], [50_000, 1]);
  });
});

describe('remove a traveller', () => {
  const remove = async (staff: { token: string }, id: string, travellerId: string, over: Record<string, unknown> = {}) =>
    desk.api.request('POST', `/cc/applications/${id}/travellers/${travellerId}/remove`, { token: staff.token, body: { reason: WHY, version: (await fresh(id)).updatedAt.toISOString(), ...over } });
  const people = (bookingId: string) => prisma.bookingTraveller.findMany({ where: { bookingId }, orderBy: { id: 'asc' } });

  test('the price and seats go down by one, what is then held too much is owed, the name stays on record, the traveller is told', async () => {
    const { booking, departure, member } = await desk.paidBooking({ travellers: 3 });
    const [who] = await people(booking.id);
    assert.equal((await remove(desk.ann, booking.id, who!.id, { reason: '' })).status, 422);
    const few = await desk.staffWith('owed-look', ['bookings.view']);
    assert.equal((await remove(few, booking.id, who!.id)).status, 403);
    const r = await remove(desk.ann, booking.id, who!.id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.travellers, after.totalAmount, after.amountPaid, after.departure.seatsBooked], ['CONFIRMED', 2, 200_000, 300_000, 2]);
    assert.deepEqual([after.refundDue!.amountDue, after.refundDue!.entries[0]!.cause, after.refundDue!.entries[0]!.reason], [100_000, 'TRAVELLER_LEFT', WHY]);
    assert.ok((await people(booking.id)).find((person) => person.id === who!.id)!.leftAt);
    const entry = (await audits(booking.id)).at(-1)!;
    assert.deepEqual([entry.actorId, JSON.parse(entry.after!).reason, JSON.parse(entry.after!).owedBack], [desk.ann.id, WHY, 100_000]);
    assert.match((await notices(booking.userId)).at(-1)!.body, /is no longer on this booking.*200,000.*100,000 is owed back to you/);
    const page = await desk.api.request('GET', `/community/applications/${booking.reference}`, { token: member.token });
    assert.deepEqual([page.body.travellers.length, page.body.outstanding], [2, 0]);
    // Cancelled afterwards: seats go back once each, and the rest becomes owed too.
    await desk.decide(desk.ann, booking.id, 'cancel');
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked, 0);
    assert.equal((await figures(booking.id)).due, 300_000);
  });

  test('part paid: only the balance goes down; the last person cannot be removed; a closed booking cannot be changed', async () => {
    const { booking } = await desk.paidBooking({ travellers: 2, paid: 50_000 });
    const [a, b] = await people(booking.id);
    const r = await remove(desk.ann, booking.id, a!.id);
    assert.deepEqual([r.status, r.body.outstanding, r.body.refundDue], [200, 50_000, null]);
    assert.equal((await remove(desk.ann, booking.id, a!.id)).body.error.code, 'already_removed');
    assert.equal((await remove(desk.ann, booking.id, b!.id)).body.error.code, 'last_traveller');
    await desk.decide(desk.ann, booking.id, 'cancel');
    assert.equal((await remove(desk.ann, booking.id, b!.id)).body.error.code, 'booking_closed');
    assert.equal((await figures(booking.id)).due, 50_000);
  });

  test('two people removed at once from the same page: one goes, the other is asked again; never against a cancellation', async () => {
    const { booking } = await desk.paidBooking({ travellers: 3 });
    const [a, b] = await people(booking.id);
    const version = (await fresh(booking.id)).updatedAt.toISOString();
    const answers = await Promise.all([remove(desk.ann, booking.id, a!.id, { version }), remove(desk.ben, booking.id, b!.id, { version }), remove(desk.ben, booking.id, a!.id, { version })]);
    assert.equal(answers.filter((r) => r.status === 200).length, 1, codes(answers).join());
    const now = await fresh(booking.id);
    assert.deepEqual([now.travellers, now.departure.seatsBooked, now.refundDue!.amountDue], [2, 2, 100_000]);

    for (let round = 0; round < 3; round += 1) {
      const next = await desk.paidBooking({ travellers: 2 });
      const [who] = await people(next.booking.id);
      await Promise.all([remove(desk.ann, next.booking.id, who!.id), desk.decide(desk.ben, next.booking.id, 'cancel')]);
      const end = await fresh(next.booking.id);
      assert.deepEqual([end.status, end.departure.seatsBooked, end.refundDue!.amountDue], ['CANCELLED', 0, 200_000]);
    }
  });

  test('nobody removes a traveller from, or cancels money on, their own booking', async () => {
    const { booking } = await desk.paidBooking({ travellers: 2 });
    await prisma.booking.update({ where: { id: booking.id }, data: { userId: desk.ann.id } });
    const [who] = await people(booking.id);
    assert.equal((await remove(desk.ann, booking.id, who!.id)).status, 403);
    assert.equal((await fresh(booking.id)).travellers, 2);
  });
});
