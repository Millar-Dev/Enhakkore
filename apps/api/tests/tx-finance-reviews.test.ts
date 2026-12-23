import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openTicketDesk, reg, seven, uniq, WHY, type Staff, type TicketDesk } from './ticketDesk';

/** Older records a second person has to look at, and money owed to deleted accounts (repair 2, part B). */
let d: TicketDesk;
before(async () => { d = await openTicketDesk(); });
after(async () => { await d.api.close(); });

const code = (r: { body: any }) => r.body?.error?.code;
const bought = async (quantity = 1, options: Parameters<TicketDesk['event']>[0] = {}) => {
  const { isDemo, ...rest } = options;
  const on = await d.event(rest);
  const ticket = await d.buy(on, quantity);
  await d.ok(d.pay(ticket.id, quantity * 10_000));
  if (isDemo) await prisma.event.update({ where: { id: on.id }, data: { isDemo } });
  return { on, ...ticket };
};
/** Closed the way it was before this repair: the money stays on it and nothing says it is owed. */
const older = async (options: Parameters<TicketDesk['event']>[0] = {}) => {
  const ticket = await bought(1, options);
  await prisma.eventRegistration.update({ where: { id: ticket.id }, data: { status: 'CANCELLED' } });
  return ticket;
};
const list = async (query = '') => d.ok(d.get(`/cc/finance/reviews?pageSize=100${query}`, d.fay.token));
const find = async (reference: string, query = '') => (await list(query)).items.find((row: any) => row.reference === reference);
const check = async (item: any, result: string, by: Staff = d.fay, note = 'Looked at the bank statement of that week') => d.api.request('POST', '/cc/finance/reviews', { token: by.token, body: { kind: item.kind, id: item.id, result, note, version: item.version } });
const decide = (id: string, action: string, by: Staff = d.gil, note = 'I looked at it as well') => d.api.request('POST', `/cc/finance/reviews/${id}/decision`, { token: by.token, body: { action, note } });
const erase = async (member: { token: string }) => d.ok(d.api.request('POST', '/me/delete-account', { token: member.token, body: { password: 'TestPass-123', confirm: 'DELETE' } }));

describe('the list', () => {
  test('finds each kind, trips and tickets, and leaves out demos, test payments and what is already owed', async () => {
    const held = await older();
    const demo = await older({ isDemo: true });
    const gone = await bought();
    await prisma.event.update({ where: { id: gone.on.id }, data: { status: 'ARCHIVED' } });
    const partly = await older();
    await prisma.financeTransaction.create({ data: { type: 'REFUND', status: 'VERIFIED', date: new Date(), amount: 4_000, currency: 'TZS', category: 'REFUND', registrationId: partly.id } });
    await prisma.eventRegistration.update({ where: { id: partly.id }, data: { amountPaid: 6_000 } });
    const proof = await older();
    await prisma.eventRegistration.update({ where: { id: proof.id }, data: { status: 'REFUNDED', amountPaid: 0 } });
    const owed = await bought();
    await d.ok(d.close(owed.id));
    const trip = await d.paidBooking();
    await prisma.booking.update({ where: { id: trip.booking.id }, data: { status: 'CANCELLED' } });
    const before = JSON.stringify([await reg(held.id), await reg(partly.id)]);
    assert.equal((await find(held.reference)).group, 'HELD_CLOSED');
    assert.equal((await find(trip.booking.reference)).group, 'HELD_CLOSED');
    assert.equal((await find(gone.reference)).group, 'EVENT_GONE');
    const half = await find(partly.reference);
    assert.deepEqual([half.group, half.held, half.recordedAsReturned], ['PARTLY_REFUNDED', 6_000, 4_000]);
    assert.equal((await find(proof.reference)).group, 'NO_PROOF');
    assert.equal(await find(demo.reference), undefined);
    assert.equal(await find(owed.reference), undefined);
    assert.equal(JSON.stringify([await reg(held.id), await reg(partly.id)]), before, 'opening the list changes nothing');
    const page = await d.ok(d.get('/cc/finance/reviews?pageSize=2', d.fay.token));
    assert.equal(page.items.length, 2);
    assert.equal((await d.get('/cc/finance/reviews', d.eve.token)).status, 403);
  });

  test('money found owed becomes an ordinary debt and leaves the list', async () => {
    const { id, reference } = await older();
    await d.ok(d.post(d.fay, id, 'owe', { amount: 10_000, currency: 'TZS', reason: 'Found on the review list' }));
    assert.equal(await find(reference), undefined);
    assert.equal((await seven(id)).owed, 10_000);
  });
});

describe('a second person', () => {
  test('“nothing is owed” and “already returned” count only once someone else agrees', async () => {
    for (const result of ['NOTHING_OWED', 'ALREADY_RETURNED']) {
      const { reference, id } = await older();
      const before = JSON.stringify(await reg(id));
      const item = await find(reference);
      assert.equal(code(await check(item, result, d.fay, 'short')), 'validation_error');
      assert.equal((await check(item, result, d.eve)).status, 403);
      const saved = await d.ok(check(item, result));
      assert.equal(saved.status, 'WAITING');
      assert.equal((await find(reference)).waiting.id, saved.id, 'still on the list');
      assert.equal(code(await check(item, result, d.gil)), 'review_waiting');
      assert.deepEqual([(await decide(saved.id, 'agree', d.fay)).status], [403], 'not the same person');
      const both = await Promise.all([decide(saved.id, 'agree'), decide(saved.id, 'refuse')]);
      assert.equal(both.filter((r) => r.status === 200).length, 1, 'decided once');
      if (both[0]!.status === 200) {
        assert.equal(await find(reference), undefined);
        assert.ok((await list('&view=checked')).items.some((row: any) => row.reference === reference && row.status === 'AGREED'));
      }
      assert.equal(JSON.stringify(await reg(id)), before, 'the record itself is never changed');
      assert.ok((await prisma.auditLog.count({ where: { entityId: id, action: 'finance' } })) >= 2);
    }
  });

  test('refused or taken back: listed again. More information needed: stays listed with the note', async () => {
    const { reference } = await older();
    const first = await d.ok(check(await find(reference), 'NOTHING_OWED'));
    assert.equal((await decide(first.id, 'withdraw', d.gil)).status, 403);
    await d.ok(decide(first.id, 'refuse'));
    assert.equal((await find(reference)).waiting, null);
    const second = await d.ok(check(await find(reference), 'NOTHING_OWED'));
    await d.ok(decide(second.id, 'withdraw', d.fay));
    const third = await d.ok(check(await find(reference), 'NEEDS_INFORMATION', d.fay, 'Asked the bank for the statement'));
    assert.equal(third.status, 'RECORDED');
    const row = await find(reference);
    assert.equal(row.waiting, null);
    assert.equal(row.history.length, 3);
  });

  test('a check on figures that changed no longer counts, before or after it was agreed', async () => {
    const { reference, id } = await older();
    const item = await find(reference);
    const saved = await d.ok(check(item, 'NOTHING_OWED'));
    await prisma.eventRegistration.update({ where: { id }, data: { amountPaid: 9_000 } });
    assert.equal((await find(reference)).waiting, null);
    assert.equal(code(await decide(saved.id, 'agree')), 'review_void');
    assert.equal(code(await check(item, 'NOTHING_OWED')), 'review_changed');
    const again = await d.ok(check(await find(reference), 'NOTHING_OWED'));
    await d.ok(decide(again.id, 'agree'));
    assert.equal(await find(reference), undefined);
    await prisma.eventRegistration.update({ where: { id }, data: { amountPaid: 8_000 } });
    assert.ok(await find(reference), 'listed again');
  });

  test('never by the person whose money it is', async () => {
    const { reference, id } = await older();
    await prisma.eventRegistration.update({ where: { id }, data: { userId: d.gil.id } });
    const item = await find(reference);
    assert.equal((await check(item, 'NOTHING_OWED', d.gil)).status, 403);
    const saved = await d.ok(check(item, 'NOTHING_OWED'));
    assert.equal((await decide(saved.id, 'agree')).status, 403);
  });
});

describe('deleted accounts', () => {
  test('told before, deleted, and the debt stays: Finance sees the reference and amount, never the person', async () => {
    const { id, member, reference, phone } = await bought(3);
    await prisma.eventRegistration.update({ where: { id }, data: { name: `Unusual${uniq()}`, email: `${uniq()}@example.test` } });
    const holder = await reg(id);
    await d.ok(d.cancelSome(id, 1));
    const told = await d.ok(d.get('/me/delete-account/summary', member.token));
    assert.deepEqual([told.owed, told.owedOnTicket, told.paidTickets], [[{ currency: 'TZS', amount: 10_000 }], true, 1]);
    await erase(member);
    assert.equal((await seven(id)).owed, 10_000);
    const due = (await reg(id)).refundDue!;
    const notice = await prisma.notification.findFirstOrThrow({ where: { userId: d.fay.id, dedupeKey: { startsWith: `account-deleted:${due.id}` } } });
    assert.match(notice.body, new RegExp(`^${due.reference}: TZS 10,000 is owed to a person who has deleted their account\\.$`));

    const rows = await d.ok(d.get(`/cc/refunds-due?q=${reference}`, d.fay.token));
    assert.equal(rows.items[0].accountDeleted, true);
    const phoneEnd = phone.replace(/\D/g, '').slice(-8);
    const places = [rows, await d.ok(d.get(`/cc/refunds-due/${due.id}`, d.fay.token)), await d.ok(d.get(`/cc/registrations?eventId=${holder.eventId}`, d.eve.token)), await d.ok(d.get(`/cc/registrations/${id}`, d.eve.token)), await list(), await d.ok(d.get(`/cc/events/${holder.eventId}/cancellation`, d.eve.token)), notice];
    for (const body of places) {
      const text = JSON.stringify(body);
      for (const secret of [holder.name, holder.email!, phoneEnd]) assert.ok(!text.includes(secret), `${secret} in ${text.slice(0, 80)}`);
    }
    for (const q of [holder.name, holder.email!, phoneEnd]) {
      assert.equal((await d.ok(d.get(`/cc/refunds-due?q=${encodeURIComponent(q)}`, d.fay.token))).items.length, 0, 'a search does not match either');
      assert.equal((await d.ok(d.get(`/cc/registrations?q=${encodeURIComponent(q)}`, d.eve.token))).items.length, 0);
    }
    assert.equal((await find(reference)).group, 'ACCOUNT_DELETED', 'the two paid tickets need a decision');

    // Contact details: with a reason, written down, and only while money is owed.
    const contact = (by: Staff, reason?: string) => d.api.request('POST', `/cc/refunds-due/${due.id}/contact`, { token: by.token, body: { reason } });
    assert.equal(code(await contact(d.fay)), 'validation_error');
    assert.equal((await contact(d.eve, WHY)).status, 403);
    const shown = await d.ok(contact(d.fay, 'To return the money by mobile money'));
    assert.deepEqual([shown.name, shown.email], [holder.name, holder.email]);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'view', actorId: d.fay.id } });
    assert.ok(entry.summary.includes('To return the money by mobile money') && !JSON.stringify(entry).includes(phoneEnd) && !JSON.stringify(entry).includes(holder.name));
    await d.returned(id, 10_000);
    assert.equal(code(await contact(d.fay, 'Once more')), 'nothing_owed');
  });

  test('a trip: the debt stays and Finance is told; a paid open trip goes to the review list', async () => {
    const owed = await d.paidBooking();
    await d.ok(d.decide(d.ann, owed.booking.id, 'cancel'));
    const told = await d.ok(d.get('/me/delete-account/summary', owed.member.token));
    assert.deepEqual([told.owed.length, told.owedOnTicket], [1, false]);
    await erase(owed.member);
    const due = await prisma.refundDue.findFirstOrThrow({ where: { bookingId: owed.booking.id } });
    assert.ok(due.amountDue > 0 && !due.resolvedAt);
    assert.ok(await prisma.notification.findFirst({ where: { userId: d.fay.id, dedupeKey: { startsWith: `account-deleted:${due.id}` } } }));
    const open = await d.paidBooking();
    await erase(open.member);
    assert.equal((await find(open.booking.reference)).group, 'ACCOUNT_DELETED');
  });

  test('an account still in use has nothing to open here', async () => {
    const { id } = await bought();
    await d.ok(d.close(id));
    assert.equal(code(await d.api.request('POST', `/cc/refunds-due/${(await reg(id)).refundDue!.id}/contact`, { token: d.fay.token, body: { reason: WHY } })), 'account_active');
  });
});
