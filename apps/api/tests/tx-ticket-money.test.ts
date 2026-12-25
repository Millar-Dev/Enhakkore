import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { assertTicketsAgree, openTicketDesk, reg, seven, uniq, WHY, type TicketDesk } from './ticketDesk';

/** Ticket money, one purchase at a time (repair 2, part B). */
let d: TicketDesk;
const events: string[] = [];
const event = async (options: Parameters<TicketDesk['event']>[0] = {}) => {
  const made = await d.event(options);
  events.push(made.id);
  return made;
};
const bought = async (quantity: number, price = 10_000, paid = quantity * price) => {
  const on = await event({ price });
  const ticket = await d.buy(on, quantity);
  if (paid > 0) await d.ok(d.pay(ticket.id, paid));
  return { on, ...ticket };
};
const is = async (id: string, expected: Partial<Awaited<ReturnType<typeof seven>>>, step: string) => {
  const now = await seven(id);
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, now[key as keyof typeof now]])), expected, step);
};
const refused = async (answer: Promise<{ status: number; body: any }>, code: string, status?: number) => {
  const r = await answer;
  assert.equal(r.body?.error?.code, code, JSON.stringify(r.body));
  if (status) assert.equal(r.status, status);
};

before(async () => { d = await openTicketDesk(); });
after(async () => {
  try {
    await assertTicketsAgree(events);
  } finally {
    await d.api.close();
  }
});

describe('the approved worked examples, figure by figure', () => {
  test('five tickets: some cancelled, refunded, the rest cancelled, reopened, paid, cancelled again', async () => {
    const { id, on } = await bought(5);
    const O = 50_000;
    await is(id, { price: O, value: O, received: O, returned: 0, kept: 0, owed: 0, toPay: 0, valid: 5 }, 'paid');
    await d.ok(d.cancelSome(id, 2));
    await is(id, { price: O, value: 30_000, received: O, returned: 0, owed: 20_000, toPay: 0, valid: 3 }, 'two cancelled');
    await d.ok(d.refund(id, 20_000));
    await is(id, { value: 30_000, returned: 0, checking: 20_000, owed: 0 }, 'sent, not checked: not called returned');
    await d.ok(d.verify(d.gil, (await d.line(id)).id));
    await is(id, { price: O, value: 30_000, received: O, returned: 20_000, checking: 0, owed: 0, toPay: 0 }, 'checked');
    await d.ok(d.close(id));
    await is(id, { price: O, value: 0, received: O, returned: 20_000, owed: 30_000, toPay: 0, valid: 0 }, 'the other three cancelled');
    await d.returned(id, 10_000);
    await is(id, { returned: 30_000, owed: 20_000 }, 'ten returned');
    await d.ok(d.reopen(id, 20_000));
    await is(id, { price: O, value: 30_000, received: O, returned: 30_000, owed: 0, toPay: 10_000, valid: 3 }, 'reopened: only the three, ten to pay');
    assert.equal((await reg(id)).status, 'PENDING_PAYMENT');
    await d.ok(d.pay(id, 10_000));
    await is(id, { received: 60_000, value: 30_000, toPay: 0, owed: 0 }, 'balance paid');
    assert.equal((await reg(id)).status, 'CONFIRMED');
    await d.ok(d.close(id));
    await is(id, { owed: 30_000, value: 0 }, 'cancelled again');
    await d.returned(id, 30_000);
    await is(id, { price: O, value: 0, received: 60_000, returned: 60_000, kept: 0, owed: 0, toPay: 0 }, 'all returned');
    const row = await reg(id);
    assert.deepEqual([row.quantity, row.amountDue], [5, O], 'what was bought never changes');
    assert.deepEqual(row.adjustments.map((step) => step.kind), ['CANCEL_SOME', 'CANCEL_ALL', 'REOPEN', 'CANCEL_ALL']);
    assert.equal(await prisma.refundDue.count({ where: { registrationId: id } }), 1, 'one debt');
    assert.equal(on.tickets.length, 1);
  });

  test('money kept under the terms, then the whole event cancelled: it is owed after all', async () => {
    const { id, on } = await bought(3);
    await d.ok(d.close(id));
    await d.keep(id, 5_000);
    await is(id, { kept: 5_000, owed: 25_000 }, 'five kept');
    await d.returned(id, 25_000);
    await is(id, { kept: 5_000, returned: 25_000, owed: 0 }, 'the rest returned');
    await d.ok(d.cancelEvent(on.id, 0));
    await is(id, { kept: 0, returned: 25_000, owed: 5_000 }, 'event cancelled: nothing kept');
    await d.returned(id, 5_000);
    await is(id, { price: 30_000, value: 0, received: 30_000, returned: 30_000, kept: 0, owed: 0, toPay: 0 }, 'all returned');
  });

  test('a price reduction: the ticket stays valid, only the difference goes back', async () => {
    const { id } = await bought(1, 50_000);
    await refused(d.refund(id, 5_000), 'nothing_owed', 422);
    await refused(d.reduce(id, 5_000, { reason: '' }), 'validation_error');
    await d.ok(d.reduce(id, 5_000));
    await is(id, { price: 50_000, value: 45_000, received: 50_000, owed: 5_000, toPay: 0, valid: 1 }, 'reduced');
    await d.returned(id, 5_000);
    await is(id, { price: 50_000, value: 45_000, returned: 5_000, owed: 0, toPay: 0, valid: 1 }, 'returned');
    assert.equal((await reg(id)).status, 'CONFIRMED');
    await refused(d.reduce(id, 45_001), 'invalid_amount', 422);
  });

  test('a Swahili reader gets the approved words for a reduced price and for what is still to pay', async () => {
    const told = async (userId: string) => (await prisma.notification.findMany({ where: { userId } })).map((notice) => notice.body);
    const reduced = await bought(1, 50_000);
    const part = await d.buy(await d.event(), 2);
    for (const { member } of [reduced, part]) await prisma.user.update({ where: { id: member.id }, data: { locale: 'sw' } });
    await d.ok(d.reduce(reduced.id, 5_000));
    assert.ok((await told(reduced.member.id)).includes('Bei ya tiketi imepunguzwa. Unastahili kurudishiwa TZS 5,000.'));
    await d.ok(d.pay(part.id, 5_000));
    await d.ok(d.close(part.id));
    await d.ok(d.reopen(part.id, 5_000));
    const last = (await told(part.member.id)).find((body) => body?.startsWith('Tiketi yako imefunguliwa tena.'));
    assert.ok(last?.endsWith(' Bado unatakiwa kulipa TZS 15,000.'), String(last));
  });

  test('partly paid: cancelling some owes only the excess, or lowers the balance', async () => {
    const more = await bought(5, 10_000, 35_000);
    await d.ok(d.cancelSome(more.id, 2));
    await is(more.id, { value: 30_000, owed: 5_000, toPay: 0 }, '35 paid');
    assert.equal((await reg(more.id)).status, 'CONFIRMED', 'what is left is fully paid');
    const less = await bought(5, 10_000, 20_000);
    await refused(d.reduce(less.id, 1_000), 'not_fully_paid', 422);
    await d.ok(d.cancelSome(less.id, 2));
    await is(less.id, { value: 30_000, owed: 0, toPay: 10_000 }, '20 paid');
    assert.equal((await reg(less.id)).status, 'PENDING_PAYMENT');
  });
});

describe('cancelling some of the tickets', () => {
  test('one, then two more, then the rest: one debt, three numbered lines; a later ticket price has no effect', async () => {
    const { id, on } = await bought(5);
    await d.ok(d.cancelSome(id, 1));
    await prisma.eventTicket.update({ where: { id: on.tickets[0]!.id }, data: { price: 99_000 } });
    await d.ok(d.cancelSome(id, 2));
    await is(id, { price: 50_000, value: 20_000, owed: 30_000, valid: 2 }, 'three cancelled');
    await d.ok(d.close(id));
    const row = await reg(id);
    assert.deepEqual(row.adjustments.map((step) => [step.sequence, step.quantityBefore, step.quantityAfter, step.amountOwed]), [[1, 5, 4, 10_000], [2, 4, 2, 20_000], [3, 2, 0, 20_000]]);
    assert.equal(row.refundDue!.amountDue, 50_000);
    assert.equal(row.refundDue!.entries.filter((entry) => entry.kind === 'ADDED').length, 3);
  });

  test('an uneven price is divided once, rounded for the holder, and adds up at the end', async () => {
    const { id } = await bought(3, 3_333);
    await d.ok(d.reduce(id, 1));
    await is(id, { value: 9_998 }, 'reduced by one');
    await d.ok(d.cancelSome(id, 1));
    await is(id, { value: 6_665, owed: 3_334 }, 'two left');
    await d.ok(d.cancelSome(id, 1));
    await is(id, { value: 3_332, owed: 6_667 }, 'one left');
    await d.ok(d.close(id));
    await is(id, { owed: 9_999 }, 'all of it');
  });

  test('refused: more than are valid, the last one, a price nobody was shown, a pass already scanned, tickets already used at the door', async () => {
    const { id, member, on } = await bought(4);
    await refused(d.cancelSome(id, 1, { value: 1 }), 'registration_changed', 409);
    await refused(d.cancelSome(id, 4, { value: 0 }), 'cannot_cancel_some', 422);
    await refused(d.cancelSome(id, 1, { reason: 'no' }), 'validation_error');
    await d.ok(d.api.request('POST', '/cc/registrations/check-in', { token: d.eve.token, body: { reference: (await reg(id)).reference, count: 3 } }));
    await refused(d.cancelSome(id, 2), 'cannot_cancel_some', 422);
    await d.ok(d.cancelSome(id, 1));
    // The door admits what is still valid, not what was bought.
    const door = await d.api.request('POST', '/cc/registrations/check-in', { token: d.eve.token, body: { reference: (await reg(id)).reference, count: 1 } });
    assert.equal(door.status, 422, JSON.stringify(door.body));
    assert.match(door.body.error.message, /3 of 3/);
    assert.ok(member && on);

    const scanned = await bought(3);
    await d.get('/passes/mine', scanned.member.token);
    const pass = await prisma.pass.findFirstOrThrow({ where: { subjectId: scanned.id } });
    await d.ok(d.api.request('POST', `/passes/${pass.id}/check-in`, { token: d.owner }));
    assert.equal((await reg(scanned.id)).checkedInCount, 1);
    await refused(d.cancelSome(scanned.id, 1), 'cannot_cancel_some', 422);
    await is(scanned.id, { valid: 3, owed: 0 }, 'nothing changed');
    await d.ok(d.close(scanned.id));
    await is(scanned.id, { owed: 30_000 }, 'the whole purchase can still be cancelled');
  });

  test('two purchases of one person are separate', async () => {
    // Repair 5 (J-8): a signed-in member no longer registers twice for a free event, so the two
    // purchases are made on a paid event, where buying more tickets later is still allowed.
    const on = await event({ price: 10_000 });
    const first = await d.buy(on, 2);
    await d.ok(d.pay(first.id, 20_000));
    const second = await d.buy(on, 3, { member: first.member, phone: first.phone });
    await d.ok(d.pay(second.id, 30_000));
    await d.ok(d.cancelSome(second.id, 1));
    await is(first.id, { valid: 2 }, 'first untouched');
    await is(second.id, { valid: 2 }, 'second changed');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: on.tickets[0]!.id } })).sold, 4);
  });
});

describe('opening a closed purchase again', () => {
  test('needs the agreement, the exact amount, and once per closing; nothing is saved when refused', async () => {
    const { id, reference, member } = await bought(2);
    await d.ok(d.close(id));
    for (const missing of ['agreedHow', 'agreedOn', 'agreementNote', 'reason']) await refused(d.reopen(id, 20_000, { [missing]: undefined }), 'validation_error');
    await refused(d.reopen(id, 20_000, { agreedOn: '2099-01-01' }), 'validation_error');
    await refused(d.reopen(id, 19_999), 'registration_changed', 409);
    await refused(d.post(d.eve, id, 'status', { status: 'CONFIRMED', reason: WHY }), 'reopen_required', 422);
    await is(id, { owed: 20_000, valid: 0 }, 'still closed');
    const before = await d.get('/passes/mine', member.token);
    assert.ok(before.body);
    await d.ok(d.reopen(id, 20_000));
    await is(id, { owed: 0, value: 20_000, toPay: 0, valid: 2 }, 'open and paid');
    await refused(d.reopen(id, 0), 'already_decided', 409);
    const row = await reg(id);
    const step = row.adjustments.at(-1)!;
    assert.deepEqual([step.kind, step.amountUsed, step.agreedHow, step.createdById, step.reopensId], ['REOPEN', 20_000, 'WHATSAPP', d.eve.id, row.adjustments[0]!.id]);
    assert.equal(row.refundDue!.entries.length, 2, 'the debt and its history are still there');
    const told = await prisma.notification.findMany({ where: { userId: member.id, title: row.event.title } });
    assert.ok(told.some((notice) => notice.body.startsWith('Your ticket is open again. As you agreed, your money')), reference);
    const passes = await d.get('/passes/mine', member.token);
    assert.equal(passes.body.items.find((pass: any) => pass.title === row.event.title || pass.subjectId === id)?.status ?? 'VALID', 'VALID');
  });

  test('only the last closing is undone; tickets cancelled before it stay cancelled; an older debt stays owed', async () => {
    const { id } = await bought(5);
    await d.ok(d.cancelSome(id, 2));
    await d.ok(d.close(id));
    await is(id, { owed: 50_000 }, 'all owed');
    await d.ok(d.reopen(id, 30_000));
    await is(id, { valid: 3, value: 30_000, owed: 20_000, toPay: 0 }, 'the first two stay owed');
  });

  test('money already sent is never used; refused while a refund or a request to keep money waits', async () => {
    const { id } = await bought(3);
    await d.ok(d.close(id));
    await d.ok(d.refund(id, 10_000));
    await refused(d.reopen(id, 20_000), 'refund_waiting', 422);
    await d.ok(d.verify(d.gil, (await d.line(id)).id));
    const due = (await reg(id)).refundDue!;
    const asked = await d.ok(d.api.request('POST', `/cc/refunds-due/${due.id}/reductions`, { token: d.fay.token, body: { amount: 4_000, currency: 'TZS', reason: WHY, terms: 'Tickets cancelled late: part is kept' } }));
    await refused(d.reopen(id, 20_000), 'proposal_waiting', 422);
    await d.ok(d.api.request('POST', `/cc/refunds-due/reductions/${asked.proposal.id}/decision`, { token: d.gil.token, body: { action: 'approve' } }));
    await is(id, { returned: 10_000, kept: 4_000, owed: 16_000 }, 'part kept for this cancellation');
    await d.ok(d.reopen(id, 20_000));
    await is(id, { returned: 10_000, kept: 0, owed: 0, value: 30_000, toPay: 10_000 }, 'what was kept for this cancellation pays again; what was sent does not');
  });

  test('money kept because of an earlier cancellation stays kept', async () => {
    const { id } = await bought(4);
    await d.ok(d.cancelSome(id, 1));
    await d.keep(id, 6_000);
    await d.ok(d.close(id));
    await is(id, { kept: 6_000, owed: 34_000 }, 'closed');
    await d.ok(d.reopen(id, 30_000));
    await is(id, { kept: 6_000, owed: 4_000, value: 30_000, toPay: 0 }, 'earlier part kept, earlier debt owed');
  });

  test('refused when the places are gone, the event is over, hidden or cancelled', async () => {
    const on = await event({ places: 2 });
    const first = await d.buy(on, 2);
    await d.ok(d.pay(first.id, 20_000));
    await d.ok(d.close(first.id));
    await d.buy(on, 1);
    await refused(d.reopen(first.id, 20_000), 'sold_out', 409);
    await is(first.id, { owed: 20_000 }, 'still owed');
    const over = await bought(1);
    await d.ok(d.close(over.id));
    await prisma.event.update({ where: { id: over.on.id }, data: { startsAt: new Date(Date.now() - 2e8), endsAt: new Date(Date.now() - 1e8) } });
    await refused(d.reopen(over.id, 10_000), 'event_over', 422);
    await prisma.event.update({ where: { id: over.on.id }, data: { startsAt: new Date(Date.now() + 2e8), endsAt: null, status: 'ARCHIVED' } });
    await refused(d.reopen(over.id, 10_000), 'event_not_published', 422);
  });

  test('an unpaid ticket opened again gets a new hold from that moment', async () => {
    const { id, on } = await bought(1, 10_000, 0);
    await d.ok(d.close(id));
    await prisma.eventRegistration.update({ where: { id }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
    await d.ok(d.reopen(id, 0));
    await d.get(`/cc/registrations?eventId=${on.id}`, d.eve.token);
    assert.equal((await reg(id)).status, 'PENDING_PAYMENT', 'not released at once');
    await prisma.registrationAdjustment.updateMany({ where: { registrationId: id, kind: 'REOPEN' }, data: { createdAt: new Date(Date.now() - 86_400_000) } });
    await d.get(`/cc/registrations?eventId=${on.id}`, d.eve.token);
    assert.equal((await reg(id)).status, 'CANCELLED', 'released when its time is over');
    await d.ok(d.reopen(id, 0));
    assert.equal((await reg(id)).status, 'PENDING_PAYMENT', 'and it can be opened once more');
  });

  test('closed before this repair with money still on it: shown, written down as owed, then used', async () => {
    const { id, on } = await bought(2);
    await prisma.eventRegistration.update({ where: { id }, data: { status: 'CANCELLED' } });
    await prisma.eventTicket.update({ where: { id: on.tickets[0]!.id }, data: { sold: 0 } });
    const page = await d.ok(d.get(`/cc/registrations/${id}`, d.eve.token));
    assert.deepEqual([page.options.reopen.unrecorded, page.options.reopen.uses], [20_000, 20_000]);
    await d.ok(d.reopen(id, 20_000));
    const row = await reg(id);
    assert.deepEqual(row.refundDue!.entries.map((entry) => entry.kind), ['ADDED', 'USED']);
    await is(id, { owed: 0, value: 20_000, toPay: 0, received: 20_000 }, 'open again');
    const other = await bought(1);
    await prisma.eventRegistration.update({ where: { id: other.id }, data: { status: 'CANCELLED' } });
    await prisma.eventTicket.update({ where: { id: other.on.tickets[0]!.id }, data: { sold: 0 } });
    await d.ok(d.post(d.fay, other.id, 'owe', { amount: 10_000, currency: 'TZS', reason: 'Left over from before this list' }));
    await is(other.id, { owed: 10_000 }, 'recorded as owed');
  });
});

describe('money coming in', () => {
  test('evidence, currency, and more than is due only when staff say it really arrived', async () => {
    const { id } = await bought(1, 10_000, 0);
    await refused(d.pay(id, 10_000, { reference: '' }), 'validation_error');
    await refused(d.pay(id, 10_000, { method: 'CASH', reference: undefined }), 'validation_error');
    await refused(d.pay(id, 10_000, { currency: 'USD' }), 'currency_mismatch');
    await refused(d.pay(id, 12_000), 'invalid_amount', 422);
    await is(id, { received: 0 }, 'nothing saved');
    await d.ok(d.pay(id, 12_000, { confirmOwedBack: true }));
    await is(id, { received: 12_000, owed: 2_000, toPay: 0, value: 10_000 }, 'overpaid');
    assert.equal((await reg(id)).status, 'CONFIRMED');
    await d.ok(d.close(id));
    await refused(d.pay(id, 3_000), 'owed_back_confirm', 422);
    await d.ok(d.pay(id, 3_000, { confirmOwedBack: true }));
    await is(id, { received: 15_000, owed: 15_000 }, 'late payment on a closed ticket');
    assert.equal((await reg(id)).status, 'CANCELLED', 'it stays closed');
  });

  test('one reference counts once, across tickets and trips, in and out', async () => {
    const [a, b] = [await bought(1, 10_000, 0), await bought(1, 10_000, 0)];
    const reference = `SHARED${uniq()}`;
    await d.ok(d.pay(a.id, 10_000, { reference }));
    await refused(d.pay(b.id, 10_000, { reference: reference.toLowerCase() }), 'reference_used', 409);
    await d.ok(d.close(a.id));
    const out = `SHAREDOUT${uniq()}`;
    await d.ok(d.refund(a.id, 4_000, { reference: out }));
    const trip = await d.paidBooking();
    const again = await d.refund(a.id, 4_000, { reference: out });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    const onTrip = await d.api.request('POST', `/cc/applications/${trip.booking.id}/refund`, { token: d.ann.token, body: { amount: 1_000, currency: 'TZS', method: 'MOBILE_MONEY', reference: out, reason: WHY, cancel: false, version: trip.booking.updatedAt.toISOString() } });
    assert.equal(onTrip.status, 409, JSON.stringify(onTrip.body));
  });

  test('US dollars: cents are exact, and another currency is refused', async () => {
    const on = await event({ price: 1_005, currency: 'USD' });
    const { id } = await d.buy(on, 3);
    await refused(d.pay(id, 30.15), 'currency_mismatch');
    await d.ok(d.pay(id, 30.15, { currency: 'USD' }));
    await d.ok(d.cancelSome(id, 1));
    await is(id, { value: 2_010, owed: 1_005 }, 'one cancelled');
    await refused(d.refund(id, 10.05), 'currency_mismatch');
    await d.ok(d.refund(id, 10.05, { currency: 'USD' }));
    await is(id, { owed: 0, checking: 1_005 }, 'sent');
  });
});

describe('money going out', () => {
  test('never without a debt or more than it; proof is required; the maker cannot check; a refusal owes it again', async () => {
    const { id } = await bought(2);
    await refused(d.refund(id, 1_000), 'nothing_owed', 422);
    await d.ok(d.cancelSome(id, 1));
    await refused(d.refund(id, 10_001), 'nothing_owed', 422);
    await refused(d.refund(id, 10_000, { reference: '' }), 'validation_error');
    await refused(d.refund(id, 10_000, { method: 'CASH', reference: undefined }), 'validation_error');
    await d.ok(d.refund(id, 10_000));
    const line = await d.line(id);
    assert.equal((await d.verify(d.fay, line.id)).status, 403, 'the maker cannot check it');
    await d.ok(d.reject(d.gil, line.id));
    await is(id, { owed: 10_000, checking: 0, returned: 0, value: 10_000, valid: 1 }, 'owed again, value unchanged');
    assert.ok(await prisma.notification.findFirst({ where: { userId: d.fay.id, title: { contains: 'Refund refused' }, dedupeKey: `refund-refused:${line.id}` } }), 'the recorder is told');
    await d.returned(id, 10_000);
    await is(id, { returned: 10_000, owed: 0 }, 'returned');
  });

  test('a payment that never arrived: before and after some tickets are cancelled, never owed and to pay at once', async () => {
    const plain = await bought(2);
    await d.ok(d.notReceived(d.gil, (await d.line(plain.id, 'INCOME')).id));
    await is(plain.id, { received: 0, owed: 0, toPay: 20_000 }, 'to pay again');
    assert.equal((await reg(plain.id)).status, 'CONFIRMED', 'people decide about the place');
    assert.ok(await prisma.notification.findFirst({ where: { userId: d.eve.id, title: { contains: (await reg(plain.id)).reference } } }), 'events staff are told');

    const mixed = await bought(4, 10_000, 15_000);
    await d.ok(d.pay(mixed.id, 25_000));
    const second = await d.line(mixed.id, 'INCOME');
    await d.ok(d.cancelSome(mixed.id, 2));
    await is(mixed.id, { value: 20_000, owed: 20_000 }, 'two cancelled');
    await d.ok(d.notReceived(d.gil, second.id));
    await is(mixed.id, { received: 15_000, value: 20_000, owed: 0, toPay: 5_000 }, 'recalculated');

    const sent = await bought(1);
    const only = await d.line(sent.id, 'INCOME');
    await d.ok(d.close(sent.id));
    await d.ok(d.refund(sent.id, 10_000));
    await refused(d.notReceived(d.gil, only.id), 'already_refunded', 409);
  });

  test('a refund refused after a payment turned out not to have arrived covers the tickets first', async () => {
    const { id } = await bought(4, 10_000, 20_000);
    await d.ok(d.pay(id, 20_000));
    const second = await d.line(id, 'INCOME');
    await d.ok(d.cancelSome(id, 1));
    await d.ok(d.refund(id, 10_000));
    const out = await d.line(id);
    await d.ok(d.notReceived(d.gil, second.id));
    await is(id, { received: 20_000, checking: 10_000, owed: 0, toPay: 20_000 }, 'half never arrived');
    await d.ok(d.reject(d.gil, out.id));
    await is(id, { received: 20_000, checking: 0, owed: 0, toPay: 10_000 }, 'the refused refund pays for tickets');
  });

  test('nobody acts on their own ticket money, and each action needs its permission', async () => {
    const both = await d.staffWith('tk-both', ['events.view', 'events.edit', 'events.publish', 'finance.view', 'finance.create', 'finance.publish']);
    const on = await event();
    const mine = await d.buy(on, 2, { member: { token: both.token, id: both.id } as never });
    for (const [action, body] of Object.entries({ payments: { amount: 1, method: 'CASH', note: 'Paid at the desk today' }, status: { status: 'CANCELLED', reason: WHY }, 'cancel-tickets': { quantity: 1, value: 10_000, reason: WHY }, refund: { amount: 1, currency: 'TZS', method: 'CASH', note: 'Handed over today', reason: WHY }, 'price-reduction': { amount: 1, currency: 'TZS', reason: WHY }, reopen: { ...d.AGREED, uses: 0 }, owe: { amount: 1, currency: 'TZS', reason: 'Sample reason here' } })) {
      assert.equal((await d.post(both, mine.id, action, body)).status, 403, action);
    }
    const other = await bought(2);
    const viewer = await d.staffWith('tk-view', ['events.view']);
    const only = { eve: ['refund', 'price-reduction', 'owe'], fay: ['payments', 'status', 'cancel-tickets', 'reopen'] };
    for (const action of only.eve) assert.equal((await d.post(d.eve, other.id, action, {})).status, 403, `events staff: ${action}`);
    for (const action of only.fay) assert.equal((await d.post(d.fay, other.id, action, {})).status, 403, `finance: ${action}`);
    for (const action of [...only.eve, ...only.fay]) assert.equal((await d.post(viewer, other.id, action, {})).status, 403, `viewer: ${action}`);
  });
});

test('any mix of actions keeps every purchase adding up', async () => {
  const on = await event();
  let seed = 20261223;
  const pick = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 6; round++) {
    const { id } = await d.buy(on, 5);
    for (let step = 0; step < 12; step++) {
      const now = await seven(id);
      const line = await prisma.financeTransaction.findFirst({ where: { registrationId: id, type: 'REFUND', status: 'PENDING' } });
      const act = pick(8);
      const amount = 1_000 * (1 + pick(20));
      const answer =
        act <= 1 ? await d.pay(id, amount, { confirmOwedBack: pick(2) === 0 })
        : act === 2 ? await d.cancelSome(id, 1 + pick(2))
        : act === 3 ? await d.close(id)
        : act === 4 ? await d.refund(id, Math.max(1_000, Math.min(amount, now.owed)))
        : act === 5 && line ? await (pick(2) ? d.verify(d.gil, line.id) : d.reject(d.gil, line.id))
        : act === 6 ? await d.reduce(id, 1_000)
        : await d.reopen(id, Math.min(now.owed, (await reg(id)).currentValue ?? 50_000));
      assert.ok([200, 201, 409, 422].includes(answer.status), `${act}: ${answer.status} ${JSON.stringify(answer.body)}`);
      await assertTicketsAgree([on.id]);
      const row = await reg(id);
      assert.deepEqual([row.quantity, row.amountDue], [5, 50_000]);
    }
  }
});
