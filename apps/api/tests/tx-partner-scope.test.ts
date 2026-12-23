import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openTicketDesk, reg, WHY, type Staff, type TicketDesk } from './ticketDesk';

/** A partner account sees the people of its own events, and moves no ticket money (repair 2, part B). */
let d: TicketDesk;
let own: Staff;
let other: Staff;
let mine: { id: string; reference: string; eventId: string; name: string };
let theirs: { id: string; reference: string; eventId: string; name: string; userId: string };

before(async () => {
  d = await openTicketDesk();
  [own, other] = [await d.partner('tk-own'), await d.partner('tk-other')];
  const make = async (managerId: string) => {
    const on = await d.event({ managerId });
    const bought = await d.buy(on, 2);
    const name = `Sample ${bought.reference}`;
    await prisma.eventRegistration.update({ where: { id: bought.id }, data: { name } });
    return { id: bought.id, reference: bought.reference, eventId: on.id, name, userId: bought.member.id };
  };
  mine = await make(own.id);
  theirs = await make(other.id);
});
after(async () => { await d.api.close(); });

const get = (path: string, token = own.token) => d.api.request('GET', path, { token });

describe('reading', () => {
  test('the list, its search and its totals hold only the partner’s own events', async () => {
    for (const query of ['', `?q=${theirs.reference}`, `?q=${encodeURIComponent(theirs.name)}`, `?eventId=${theirs.eventId}`]) {
      const r = await get(`/cc/registrations${query}`);
      assert.doesNotMatch(JSON.stringify(r.body), new RegExp(theirs.reference), query);
      if (query) assert.equal(r.body.total ?? r.body.items?.length ?? 0, 0, query);
    }
    const all = await d.ok(get('/cc/registrations'));
    assert.ok(all.items.length > 0 && all.items.every((row: any) => row.reference === mine.reference));
  });

  test('one registration, the event summary, the member record and the overview', async () => {
    assert.equal((await get(`/cc/registrations/${mine.id}`)).status, 200);
    const [foreign, wrong] = [await get(`/cc/registrations/${theirs.id}`), await get('/cc/registrations/does-not-exist')];
    assert.deepEqual([foreign.status, foreign.body.error.message], [wrong.status, wrong.body.error.message], 'the same answer as for one that does not exist');
    assert.equal(foreign.status, 404);
    assert.equal((await get(`/cc/events/${mine.eventId}/summary`)).status, 200);
    assert.equal((await get(`/cc/events/${theirs.eventId}/summary`)).status, 404);
    const member = await get(`/cc/people/members/${theirs.userId}`);
    assert.doesNotMatch(JSON.stringify(member.body), new RegExp(theirs.reference));
    const overview = await d.ok(get('/cc/overview'));
    assert.doesNotMatch(JSON.stringify(overview), new RegExp(theirs.reference));
    const everyone = await prisma.eventRegistration.count({ where: { status: 'PENDING_PAYMENT' } });
    const unpaid = JSON.stringify(overview.alerts).match(/(\d+) (event )?registration/);
    if (unpaid) assert.ok(Number(unpaid[1]) <= 1 && everyone >= 2, 'counts only its own');
  });

  test('ticket debts, cancellation reports and the review list are not for partners', async () => {
    await d.ok(d.pay(theirs.id, 20_000));
    await d.ok(d.cancelSome(theirs.id, 1));
    const due = (await reg(theirs.id)).refundDue!;
    assert.doesNotMatch(JSON.stringify((await get('/cc/refunds-due')).body), new RegExp(theirs.reference));
    assert.equal((await get(`/cc/refunds-due/${due.id}`)).status, 404);
    for (const path of [`/cc/events/${mine.eventId}/cancellation`, '/cc/finance/reviews']) assert.equal((await get(path)).status, 403, path);
    assert.equal(await prisma.notification.count({ where: { userId: { in: [own.id, other.id] }, body: { contains: theirs.reference } } }), 0, 'and no notice reaches them');
  });
});

describe('acting', () => {
  test('nothing that moves money or closes tickets, not even on the partner’s own event', async () => {
    const bodies: Record<string, Record<string, unknown>> = {
      payments: { amount: 1, currency: 'TZS', method: 'CASH', note: 'Paid at the desk today' }, status: { status: 'CANCELLED', reason: WHY }, 'cancel-tickets': { quantity: 1, value: 10_000, reason: WHY },
      refund: { amount: 1, currency: 'TZS', method: 'CASH', note: 'Handed over today', reason: WHY }, 'price-reduction': { amount: 1, currency: 'TZS', reason: WHY }, reopen: { ...d.AGREED, uses: 0 }, owe: { amount: 1, currency: 'TZS', reason: 'Sample reason here' },
    };
    const before = JSON.stringify([await reg(mine.id), await reg(theirs.id)]);
    for (const [action, body] of Object.entries(bodies)) {
      assert.equal((await d.post(own, mine.id, action, body)).status, 403, `own: ${action}`);
      assert.ok([403, 404].includes((await d.post(own, theirs.id, action, body)).status), `other: ${action}`);
    }
    const due = (await reg(theirs.id)).refundDue!;
    assert.ok([403, 404].includes((await d.api.request('POST', `/cc/refunds-due/${due.id}/reductions`, { token: own.token, body: { amount: 1, currency: 'TZS', reason: WHY, terms: 'Sample terms in words' } })).status));
    assert.ok([403, 404].includes((await d.api.request('POST', `/cc/refunds-due/${due.id}/contact`, { token: own.token, body: { reason: WHY } })).status));
    assert.equal((await d.cancelEvent(mine.eventId, 2, own)).status, 403);
    assert.equal(JSON.stringify([await reg(mine.id), await reg(theirs.id)]), before, 'nothing changed');
  });

  test('checking people in: the own event only, and a wrong and a foreign reference read the same', async () => {
    await d.ok(d.pay(mine.id, 20_000));
    const checkIn = (reference: string, by = own) => d.api.request('POST', '/cc/registrations/check-in', { token: by.token, body: { reference, count: 1 } });
    const [foreign, wrong] = [await checkIn(theirs.reference), await checkIn('EV-NOTHING')];
    assert.deepEqual([foreign.status, foreign.body.error.code, foreign.body.error.message], [wrong.status, wrong.body.error.code, wrong.body.error.message]);
    assert.equal((await reg(theirs.id)).checkedInCount, 0);
    assert.equal((await checkIn(mine.reference)).status, 200);
  });

  test('an event given to someone else is lost at once; a partner who is also staff keeps the full view', async () => {
    await prisma.event.update({ where: { id: mine.eventId }, data: { managerId: other.id } });
    assert.equal((await get(`/cc/registrations/${mine.id}`)).status, 404);
    assert.equal((await get(`/cc/registrations/${mine.id}`, other.token)).status, 200);
    const role = await prisma.adminRole.create({ data: { name: `tk-staff-${Date.now()}`, permissions: JSON.stringify(['events.view']) } });
    await prisma.userAdminRole.create({ data: { userId: own.id, roleId: role.id } });
    assert.equal((await get(`/cc/registrations/${mine.id}`)).status, 200);
  });
});
