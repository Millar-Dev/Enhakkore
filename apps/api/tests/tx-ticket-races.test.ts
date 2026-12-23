import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { codes } from './moneyOwed';
import { assertTicketsAgree, openTicketDesk, reg, seven, uniq, WHY, type TicketDesk } from './ticketDesk';

/** The same ticket money, by several people at the same moment (repair 2, part B). */
let d: TicketDesk;
const events: string[] = [];
const ROUNDS = 5;
const bought = async (quantity: number, price = 10_000, places: number | null = null) => {
  const on = await d.event({ price, places });
  events.push(on.id);
  const ticket = await d.buy(on, quantity);
  await d.ok(d.pay(ticket.id, quantity * price));
  return { on, ...ticket };
};
const stamp = async (id: string) => ({ version: (await reg(id)).updatedAt.toISOString() });
const one = (answers: { status: number; body: any }[]) => {
  assert.equal(answers.filter((a) => a.status < 300).length, 1, `${codes(answers)} ${JSON.stringify(answers.map((a) => a.body?.error?.code))}`);
  assert.ok(answers.every((a) => [200, 201, 409, 422, 503].includes(a.status)), String(codes(answers)));
};

before(async () => { d = await openTicketDesk(); });
after(async () => {
  try {
    await assertTicketsAgree(events);
  } finally {
    await d.api.close();
  }
});

describe('several people at once', () => {
  test('the same cancellation, reopening, price reduction and debt happen once', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { id } = await bought(4);
      const at = await stamp(id);
      one(await Promise.all([1, 2, 3].map(() => d.cancelSome(id, 1, at))));
      const again = await stamp(id);
      one(await Promise.all([1, 2, 3].map(() => d.reduce(id, 2_000, again))));
      const closing = await stamp(id);
      one(await Promise.all([1, 2].map(() => d.close(id, closing))));
      assert.equal((await seven(id)).owed, 40_000);
      const opening = await stamp(id);
      one(await Promise.all([1, 2, 3].map(() => d.reopen(id, 28_000, opening))));
      const now = await seven(id);
      assert.deepEqual([now.valid, now.value, now.owed, now.toPay], [3, 28_000, 12_000, 0]);
      assert.equal(await prisma.refundDue.count({ where: { registrationId: id } }), 1);
      assert.deepEqual((await reg(id)).adjustments.map((step) => step.kind), ['CANCEL_SOME', 'PRICE_REDUCTION', 'CANCEL_ALL', 'REOPEN']);
    }
  });

  test('one refund is sent once, whoever records it; two references cannot send more than is owed', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { id } = await bought(1);
      await d.ok(d.close(id));
      const at = await stamp(id);
      const reference = `RACE${uniq()}`;
      one(await Promise.all([d.fay, d.gil, d.fay].map((who) => d.refund(id, 10_000, { ...at, reference }, who))));
      const other = await bought(1);
      await d.ok(d.close(other.id));
      const from = await stamp(other.id);
      one(await Promise.all([d.fay, d.gil].map((who) => d.refund(other.id, 7_000, from, who))));
      assert.equal(await prisma.financeTransaction.count({ where: { registrationId: { in: [id, other.id] }, type: 'REFUND' } }), 2);
    }
  });

  test('cancelling some against a payment, a refund, the door and the whole cancellation: the figures always add up', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const part = await d.event();
      events.push(part.id);
      const a = await d.buy(part, 4);
      await d.ok(d.pay(a.id, 20_000));
      const first = await Promise.all([d.cancelSome(a.id, 1), d.pay(a.id, 20_000)]);
      assert.ok(first.some((r) => r.status === 200), String(codes(first)));

      const b = await bought(4);
      await d.ok(d.cancelSome(b.id, 1));
      const second = await Promise.all([d.cancelSome(b.id, 1), d.refund(b.id, 10_000)]);
      assert.ok(second.some((r) => r.status < 300), String(codes(second)));

      const c = await bought(4);
      await Promise.all([d.cancelSome(c.id, 2), d.api.request('POST', '/cc/registrations/check-in', { token: d.eve.token, body: { reference: c.reference, count: 4 } })]);
      const row = await reg(c.id);
      assert.ok(row.checkedInCount <= (await seven(c.id)).valid, 'nobody in on a cancelled ticket');

      const e = await bought(3);
      await Promise.all([d.cancelSome(e.id, 1), d.close(e.id)]);
      const whole = await seven(e.id);
      assert.ok([10_000, 30_000].includes(whole.owed), String(whole.owed));
    }
  });

  test('the last places: two closed purchases opened again, or one against a new buyer: never oversold', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const on = await d.event({ places: 2 });
      events.push(on.id);
      const a = await d.buy(on, 2);
      await d.ok(d.pay(a.id, 20_000));
      await d.ok(d.close(a.id));
      const b = await d.buy(on, 2);
      await d.ok(d.pay(b.id, 20_000));
      await d.ok(d.close(b.id));
      // A new buyer is usually quicker than a reopening, so every other round is between the two reopenings alone.
      const alone = i % 2 === 0;
      const newcomer = await d.api.register('tk-new');
      const [first, second] = await Promise.all([
        d.reopen(a.id, 20_000), d.reopen(b.id, 20_000),
        !alone && d.api.request('POST', `/community/events/${on.slug}/register`, { token: newcomer.token, body: { ticketId: on.tickets[0]!.id, quantity: 2, name: 'Sample Newcomer', phone: `+25571${String(1_000_000 + i)}` } }),
      ]);
      const sold = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: on.tickets[0]!.id } })).sold;
      assert.ok(sold <= 2, `${sold} of 2`);
      // Without this the test would also pass if nothing could ever be opened again.
      if (alone) one([first, second]);
    }
  });

  test('the whole event cancelled while people pay, reopen, cancel some and are let in: nobody is left on it', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const on = await d.event();
      events.push(on.id);
      const [a, b, c] = [await d.buy(on, 2), await d.buy(on, 2), await d.buy(on, 3)];
      await d.ok(d.pay(a.id, 20_000));
      await d.ok(d.close(a.id));
      await d.ok(d.pay(c.id, 30_000));
      const [cancelled] = await Promise.all([
        d.cancelEvent(on.id, 5),
        d.reopen(a.id, 20_000), d.pay(b.id, 20_000), d.cancelSome(c.id, 1),
      ]);
      let answer = cancelled!;
      // Someone changed the number of tickets first: staff look again and confirm the new number.
      for (let tries = 0; answer.status !== 200 && tries < 5; tries++) {
        assert.ok([409, 422, 503].includes(answer.status), JSON.stringify(answer.body));
        const now = await d.ok(d.get(`/cc/events/${on.id}/cancellation`, d.eve.token));
        answer = await d.cancelEvent(on.id, now.remaining.tickets);
      }
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      const finish = await d.ok(d.get(`/cc/events/${on.id}/cancellation`, d.eve.token));
      if (finish.state === 'NOT_FINISHED') await d.ok(d.cancelEvent(on.id, finish.remaining.tickets));
      assert.equal(await prisma.eventRegistration.count({ where: { eventId: on.id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'] } } }), 0);
      for (const { id } of [a, b, c]) {
        const f = await seven(id);
        assert.equal(f.owed, f.received - f.returned - f.checking, 'everything held is owed');
        assert.equal(f.kept, 0);
      }
    }
  });
});

test('the database itself refuses a second debt for one purchase, a debt of nobody, and a debt of two', async () => {
  const { id } = await bought(1);
  await d.ok(d.close(id));
  const { booking } = await d.paidBooking();
  const base = { currency: 'TZS', amountDue: 1, dueBy: new Date() };
  const due = (await reg(id)).refundDue!;
  const { id: _i, createdAt: _c, updatedAt: _u, entries: _e, ...copy } = due as typeof due & { updatedAt?: Date };
  void _i; void _c; void _u; void _e; void base;
  await assert.rejects(prisma.refundDue.create({ data: { ...copy, reference: `RD-${uniq()}` } as never }), 'one per purchase');
  if (process.env.TEST_DATABASE_URL) {
    await assert.rejects(prisma.refundDue.create({ data: { ...copy, reference: `RD-${uniq()}`, registrationId: null, bookingId: null } as never }), 'nobody');
    const other = await bought(1);
    await assert.rejects(prisma.refundDue.create({ data: { ...copy, reference: `RD-${uniq()}`, registrationId: other.id, bookingId: booking.id } as never }), 'two owners');
  }
  await d.close(id, { reason: WHY });
  assert.equal((await reg(id)).adjustments.length, 1, 'closing a closed purchase adds nothing');
});
