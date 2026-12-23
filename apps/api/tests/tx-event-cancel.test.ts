import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { assertTicketsAgree, openTicketDesk, reg, seven, WHY, type TicketDesk } from './ticketDesk';

/** Cancelling a whole event, and everything else that must not leave its ticket holders behind (repair 2, part B). */
let d: TicketDesk;
const events: string[] = [];
const event = async (options: Parameters<TicketDesk['event']>[0] = {}) => {
  const made = await d.event(options);
  events.push(made.id);
  return made;
};
const code = (r: { body: any }) => r.body?.error?.code;
const page = (id: string) => d.ok(d.get(`/cc/events/${id}/cancellation`, d.eve.token));
const live = (eventId: string) => prisma.eventRegistration.count({ where: { eventId, status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'] } } });

before(async () => { d = await openTicketDesk(); });
after(async () => {
  try {
    await assertTicketsAgree(events);
  } finally {
    await d.api.close();
  }
});

describe('cancelling the event', () => {
  test('paid, unpaid, part-cancelled, closed, kept, checked-in and confirmed without payment: all closed, all owed, each told once', async () => {
    const on = await event();
    const paid = await d.buy(on, 2);
    await d.ok(d.pay(paid.id, 20_000));
    const unpaid = await d.buy(on, 1);
    const some = await d.buy(on, 3);
    await d.ok(d.pay(some.id, 30_000));
    await d.ok(d.cancelSome(some.id, 1));
    const closed = await d.buy(on, 2);
    await d.ok(d.pay(closed.id, 20_000));
    await d.ok(d.close(closed.id));
    await d.keep(closed.id, 5_000);
    const waiting = await d.buy(on, 1);
    await d.ok(d.pay(waiting.id, 10_000));
    await d.ok(d.close(waiting.id));
    const dueOf = (await reg(waiting.id)).refundDue!;
    const asked = await d.ok(d.api.request('POST', `/cc/refunds-due/${dueOf.id}/reductions`, { token: d.fay.token, body: { amount: 2_000, currency: 'TZS', reason: WHY, terms: 'Tickets cancelled late: part is kept' } }));
    const inside = await d.buy(on, 1);
    await d.ok(d.pay(inside.id, 10_000));
    await d.ok(d.api.request('POST', '/cc/registrations/check-in', { token: d.eve.token, body: { reference: inside.reference, count: 1 } }));
    const trusted = await d.buy(on, 1);
    await d.ok(d.post(d.eve, trusted.id, 'status', { status: 'CONFIRMED', reason: 'Paid at the door, says the host' }));

    const before = await page(on.id);
    assert.equal(before.state, 'NOT_CANCELLED');
    assert.equal(before.remaining.tickets, 7, '2 + 1 + 2 + 1 + 1');
    assert.equal(before.remaining.willBeOwed.TZS, 20_000 + 20_000 + 5_000 + 10_000);
    assert.equal(before.remaining.ofItKept.TZS, 5_000);

    assert.equal(code(await d.cancelEvent(on.id, 7, d.eve, 'no')), 'validation_error');
    const wrong = await d.cancelEvent(on.id, 6);
    assert.deepEqual([wrong.status, code(wrong)], [409, 'event_changed']);
    assert.equal(await live(on.id), 5, 'nothing changed');
    assert.equal((await d.cancelEvent(on.id, 7, d.fay)).status, 403, 'finance cannot cancel an event');

    const done = await d.ok(d.cancelEvent(on.id, 7));
    assert.deepEqual(done.failed, []);
    assert.equal(done.state, 'MONEY_OUTSTANDING');
    assert.equal(await live(on.id), 0);
    for (const [{ id }, owed] of [[paid, 20_000], [unpaid, 0], [some, 30_000], [closed, 20_000], [waiting, 10_000], [inside, 10_000], [trusted, 0]] as const) {
      const now = await seven(id);
      assert.deepEqual([now.owed, now.kept, now.value, now.toPay], [owed, 0, 0, 0]);
    }
    assert.equal((await prisma.refundDueEntry.findUniqueOrThrow({ where: { id: asked.proposal.id } })).status, 'REJECTED', 'the waiting request is refused');
    const row = (reference: string) => done.rows.find((item: any) => item.reference === reference);
    assert.equal(row(inside.reference).checkedIn, 1);
    assert.equal(row(trusted.reference).confirmedUnpaid, true);
    assert.equal(row(paid.reference).figures.owed, 20_000);

    const told = async (userId: string) => (await prisma.notification.findMany({ where: { userId, dedupeKey: { startsWith: 'event-cancelled:' } } })).length;
    const finance = async () => (await prisma.notification.findMany({ where: { userId: d.fay.id, title: `Event cancelled · ${on.title}` } })).length;
    for (const who of [paid, unpaid, some, inside, trusted, closed]) assert.equal(await told(who.member.id), 1, 'told once');
    assert.equal(await told(waiting.member.id), 0, 'already closed with everything owed: that was said when it was closed');
    assert.equal(await finance(), 1);
    assert.match((await prisma.notification.findFirstOrThrow({ where: { userId: paid.member.id, dedupeKey: `event-cancelled:${paid.id}` } })).body, /^This event was cancelled\. Your ticket is no longer valid\. The hall is closed that day/);

    // Pressing it again changes nothing and tells nobody twice.
    await d.ok(d.cancelEvent(on.id, 0));
    assert.equal(await told(paid.member.id), 1);
    assert.equal(await finance(), 1);
    assert.equal((await reg(paid.id)).adjustments.length, 1);

    // Nothing may be kept afterwards, and no ticket comes back.
    const due = (await reg(paid.id)).refundDue!;
    assert.equal((await d.api.request('POST', `/cc/refunds-due/${due.id}/reductions`, { token: d.fay.token, body: { amount: 1_000, currency: 'TZS', reason: WHY, terms: 'Any terms at all, in words' } })).status, 422);
    assert.equal(code(await d.reopen(paid.id, 20_000)), 'event_cancelled');
    assert.equal((await d.buy(on, 1).catch((error) => error)) instanceof Error, true, 'nobody can register');

    // Late money for a closed ticket is owed as well. Then the report finishes only when all is returned and checked.
    await d.ok(d.pay(unpaid.id, 10_000, { confirmOwedBack: true }));
    assert.equal((await seven(unpaid.id)).owed, 10_000);
    for (const { id } of [paid, unpaid, some, closed, waiting, inside]) await d.returned(id, (await seven(id)).owed);
    const end = await page(on.id);
    assert.equal(end.state, 'FINISHED');
    assert.equal(end.totals.returned.TZS, end.totals.received.TZS);
  });

  test('an interrupted cancellation is not finished, and the same button finishes it', async () => {
    const on = await event();
    const [a, b] = [await d.buy(on, 1), await d.buy(on, 2)];
    await d.ok(d.pay(a.id, 10_000));
    await d.ok(d.pay(b.id, 20_000));
    // As if the server stopped right after closing the event.
    await prisma.event.update({ where: { id: on.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'The hall is closed that day', cancelledById: d.eve.id } });
    const half = await page(on.id);
    assert.deepEqual([half.state, half.remaining.tickets], ['NOT_FINISHED', 3]);
    const overview = await d.ok(d.get('/cc/overview', d.owner));
    assert.ok(overview.alerts.some((alert: any) => alert.message.includes(on.title)), 'the overview warns');
    const end = await d.ok(d.cancelEvent(on.id, 3, d.eve, undefined as never));
    assert.equal(end.state, 'MONEY_OUTSTANDING');
    assert.equal(await prisma.notification.count({ where: { userId: { in: [a.member.id, b.member.id] }, dedupeKey: { startsWith: 'event-cancelled:' } } }), 2);
  });

  test('free tickets are closed and announced too; guests are listed for the team to reach', async () => {
    const on = await event({ price: 0 });
    const member = await d.buy(on, 2);
    const guest = await d.api.request('POST', `/community/events/${on.slug}/register`, { body: { ticketId: on.tickets[0]!.id, quantity: 1, name: 'Sample Guest', phone: '+255 755 123 123' } });
    assert.equal(guest.status, 201, JSON.stringify(guest.body));
    const done = await d.ok(d.cancelEvent(on.id, 3));
    assert.equal(done.state, 'FINISHED');
    const row = done.rows.find((item: any) => item.reference === guest.body.reference);
    assert.equal(row.guest, true);
    assert.ok(row.phone);
    assert.equal(done.rows.find((item: any) => item.reference === member.reference).phone, null, 'only guests’ numbers are shown');
    assert.equal(await prisma.refundDue.count({ where: { registration: { eventId: on.id } } }), 0);
  });

  test('an event that has taken place is not cancelled this way', async () => {
    const on = await event();
    const a = await d.buy(on, 1);
    await d.ok(d.pay(a.id, 10_000));
    await prisma.event.update({ where: { id: on.id }, data: { startsAt: new Date(Date.now() - 2e8), endsAt: new Date(Date.now() - 1e8) } });
    assert.equal(code(await d.cancelEvent(on.id, 1)), 'event_over');
    assert.equal((await reg(a.id)).status, 'CONFIRMED');
  });
});

describe('no other way around it', () => {
  test('status, edit and bulk: an upcoming event with live tickets is not hidden or cancelled by a status; a cancelled one never opens again', async () => {
    const on = await event();
    await d.buy(on, 1);
    const row = async () => (await prisma.event.findUniqueOrThrow({ where: { id: on.id } })).status;
    const status = (to: string) => d.api.request('POST', `/cc/r/events/${on.id}/status`, { token: d.owner, body: { status: to } });
    const bulk = (action: string) => d.api.request('POST', '/cc/r/events/bulk', { token: d.owner, body: { ids: [on.id], action } });
    for (const to of ['ARCHIVED', 'DRAFT', 'CANCELLED']) {
      const r = await status(to);
      assert.ok(r.status >= 400, `${to}: ${r.status}`);
      const edited = await d.api.request('PATCH', `/cc/r/events/${on.id}`, { token: d.owner, body: { values: { status: to } } });
      assert.equal(await row(), 'PUBLISHED', `edit to ${to}: ${edited.status}`);
    }
    for (const action of ['archive', 'unpublish', 'delete']) await bulk(action);
    assert.equal(await row(), 'PUBLISHED', 'bulk');
    await d.ok(d.cancelEvent(on.id, 1));
    for (const to of ['PUBLISHED', 'DRAFT', 'SOLD_OUT']) assert.ok((await status(to)).status >= 400, to);
    await bulk('publish');
    assert.equal(await row(), 'CANCELLED');
    const restored = await d.api.request('POST', `/cc/moderation/EVENT/${on.id}/restore`, { token: d.owner, body: { reason: WHY } });
    assert.ok(restored.status >= 400);
    assert.equal(await row(), 'CANCELLED');
  });

  test('closing one ticket, a payment recorded late, a refusal: the holder reads what happened, in their own language', async () => {
    const on = await event();
    const a = await d.buy(on, 1);
    await prisma.user.update({ where: { id: a.member.id }, data: { locale: 'sw' } });
    await d.ok(d.pay(a.id, 10_000));
    await d.ok(d.close(a.id));
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: a.member.id, body: { startsWith: 'Tiketi yako imeghairiwa.' } } });
    assert.match(note.body, /10[,. ]000/);
    await d.ok(d.reopen(a.id, 10_000));
    assert.ok(await prisma.notification.findFirst({ where: { userId: a.member.id, body: { startsWith: 'Tiketi yako imefunguliwa tena. Kama ulivyokubali, pesa zako tulizopaswa kukurudishia zimetumika kulipia tiketi hii.' } } }));
    await d.ok(d.cancelEvent(on.id, 1));
    assert.ok(await prisma.notification.findFirst({ where: { userId: a.member.id, body: { startsWith: 'Tukio hili limeghairiwa. Tiketi yako haitumiki tena.' } } }));
  });

  test('what the holder sees on the event, in My Experiences, payments and passes', async () => {
    const on = await event();
    const a = await d.buy(on, 3);
    await d.ok(d.pay(a.id, 30_000));
    const token = a.member.token;
    await d.ok(d.cancelSome(a.id, 1));
    let seen = await d.ok(d.get(`/public/events/${on.slug}`, token));
    assert.equal(seen.viewer.registration.amountDue, 0, 'installed apps read this as still to pay');
    assert.deepEqual([seen.viewerTickets[0].validQuantity, seen.viewerTickets[0].moneyBack.owed], [2, 10_000]);
    const experiences = async () => { const all = await d.ok(d.get('/community/my-experiences', token)); return [...all.upcoming, ...all.past]; };
    let mine = await experiences();
    assert.equal(mine.find((row: any) => row.reference === a.reference).ticket.validQuantity, 2);
    const payments = await d.ok(d.get('/account/payments', token));
    assert.ok(payments.returns.some((row: any) => row.bookingReference === a.reference && row.href === `/events/${on.slug}`));
    await d.ok(d.close(a.id));
    seen = await d.ok(d.get(`/public/events/${on.slug}`, token));
    assert.equal(seen.viewer.registration, null);
    assert.equal(seen.viewerTickets[0].closed, true);
    assert.doesNotMatch(JSON.stringify([seen, mine, payments]), new RegExp(WHY), 'the team’s own reason stays with the team');
    await d.ok(d.reopen(a.id, 20_000));
    seen = await d.ok(d.get(`/public/events/${on.slug}`, token));
    assert.equal(seen.viewerTickets[0].reopenedWithOwedMoney, true);
    mine = await experiences();
    assert.equal(mine.find((row: any) => row.reference === a.reference).status, 'CONFIRMED');
    const stranger = await d.api.register('tk-stranger');
    assert.deepEqual((await d.ok(d.get(`/public/events/${on.slug}`, stranger.token))).viewerTickets, []);
    assert.equal((await d.get(`/public/events/${on.slug}`, '')).body.viewerTickets, undefined);
  });
});
