import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { type Desk, TERMS, WHY, assertBooksAgree, audits, codes, figures, fresh, lines, notices, openDesk, uniq } from './moneyOwed';

/**
 * Money owed back when a paid trip booking closes (repair 2, part A).
 *
 * Closing a booking with money on it used to leave no trace that anything was
 * owed: staff cancelled, declined or the traveller withdrew, and the money was
 * simply forgotten. What must hold now:
 *  - closing and owing are one transaction, whoever closes and however many at once;
 *  - a refund counts when recorded, and finishes the debt only when a second person verifies it;
 *  - nothing is called "Refunded" before that, for the traveller or the team;
 *  - a debt goes down only by verified refunds, or by two people under the terms;
 *  - every step says who, when and why.
 */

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

describe('closing a paid booking leaves a debt', () => {
  test('staff cancel a confirmed booking: everything held is owed, seats go back, finance and the traveller are told, the audit entry has the amount', async () => {
    const { booking, member } = await desk.paidBooking({ travellers: 2 });
    const r = await desk.decide(desk.ann, booking.id, 'cancel');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.departure.seatsBooked], ['CANCELLED', 0]);
    assert.deepEqual(await figures(booking.id), { held: 200_000, due: 200_000, recorded: 0, verified: 0, kept: 0, done: false });
    assert.deepEqual(after.refundDue!.entries.map((entry) => [entry.cause, entry.amount, entry.createdById]), [['CANCELLED_BY_TEAM', 200_000, desk.ann.id]]);
    const days = (after.refundDue!.dueBy.getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 13.9 && days <= 14, `due in 14 days, got ${days}`);
    const told = (await notices(booking.userId)).at(-1)!;
    assert.match(told.body, /200,000 is owed back to you/);
    assert.equal(await prisma.notification.count({ where: { userId: desk.ben.id, dedupeKey: { contains: after.refundDue!.entries[0]!.id } } }), 1, 'finance told once');
    const entry = (await audits(booking.id)).at(-1)!;
    assert.deepEqual([entry.actorId, JSON.parse(entry.after!).owedBack], [desk.ann.id, 200_000]);
    const seen = await desk.seenBy(member.token, booking.reference);
    for (const view of seen.all) assert.equal(view.status, 'CANCELLED');
    assert.match(seen.payment.paymentStatusLabel, /200,000 is owed back to you/);
    assert.equal(seen.trips!.moneyBack.owed, 200_000);
  });

  test('a declined application and a withdrawn one owe what was paid; an unpaid one owes nothing', async () => {
    const declined = await desk.paidBooking({ paid: 40_000 });
    assert.equal((await desk.decide(desk.ann, declined.booking.id, 'decline')).status, 200);
    assert.deepEqual(await figures(declined.booking.id), { held: 40_000, due: 40_000, recorded: 0, verified: 0, kept: 0, done: false });

    const left = await desk.paidBooking({ paid: 30_000 });
    const r = await desk.api.request('POST', `/community/applications/${left.booking.reference}/withdraw`, { token: left.member.token });
    assert.deepEqual([r.status, r.body.owedBack], [200, { amount: 30_000, currency: 'TZS' }]);
    const after = await fresh(left.booking.id);
    assert.deepEqual([after.status, after.paymentStatus, after.refundDue!.entries[0]!.cause], ['CANCELLED', 'CANCELLED', 'WITHDRAWN']);
    assert.match((await audits(left.booking.id)).at(-1)!.summary, /withdrawn by the applicant, with money to return/);

    const unpaid = await desk.apply((await desk.departure()).id);
    assert.equal((await desk.api.request('POST', `/community/applications/${unpaid.booking.reference}/withdraw`, { token: unpaid.member.token })).status, 200);
    assert.equal((await fresh(unpaid.booking.id)).refundDue, null);
  });

  test('five closings at once (three staff, two withdrawals) close it once and owe it once', async () => {
    const { booking, member } = await desk.paidBooking({ paid: 30_000 });
    const withdraw = () => desk.api.request('POST', `/community/applications/${booking.reference}/withdraw`, { token: member.token });
    const answers = await Promise.all([desk.decide(desk.ann, booking.id, 'cancel'), desk.decide(desk.ben, booking.id, 'decline'), withdraw(), desk.decide(desk.ben, booking.id, 'cancel'), withdraw()]);
    assert.equal(answers.filter((r) => r.status === 200).length, 1, codes(answers).join());
    assert.ok(answers.every((r) => r.status < 500), codes(answers).join());
    const after = await fresh(booking.id);
    assert.equal(after.refundDue!.amountDue, 30_000);
    assert.equal(after.refundDue!.entries.length, 1);
    assert.equal(after.departure.seatsBooked, 0);
  });

  test('a payment and a cancellation at the same moment: whichever is first, all the money that arrived is owed', async () => {
    for (let round = 0; round < 4; round += 1) {
      const { booking } = await desk.paidBooking({ paid: 30_000 });
      const [paid, closed] = await Promise.all([desk.pay(desk.ann, booking.id, 20_000), desk.decide(desk.ben, booking.id, 'cancel')]);
      assert.equal(closed!.status, 200, JSON.stringify(closed!.body));
      const now = await figures(booking.id);
      assert.equal(now.held, now.due, 'everything held on a closed booking is owed');
      if (paid!.status === 200) assert.equal(now.due, 50_000);
      else assert.deepEqual([[409, 422].includes(paid!.status), now.due], [true, 30_000]);
    }
  });
});

describe('sending it back', () => {
  test('in parts: recorded, checked, then finished; the word "Refunded" appears only at the very end', async () => {
    const { booking, member } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    const shown = async () => (await desk.api.request('GET', `/cc/applications?q=${booking.reference}`, { token: desk.ben.token })).body.items[0].shownStatus;
    const refundedAnywhere = async () => (await desk.seenBy(member.token, booking.reference)).all.some((view) => view.status === 'REFUNDED' || view.paymentStatus === 'REFUNDED');

    assert.equal((await desk.refund(desk.ann, booking.id, 60_000)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 40_000, due: 100_000, recorded: 60_000, verified: 0, kept: 0, done: false });
    assert.match((await desk.seenBy(member.token, booking.reference)).payment.paymentStatusLabel, /60,000 has been recorded and is being checked\. .*40,000 still to come/);
    const [first] = await lines(booking.id);
    assert.equal((await desk.verify(desk.ann, first!.id)).status, 403, 'the recorder cannot check it');
    assert.equal((await desk.verify(desk.ben, first!.id)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 40_000, due: 100_000, recorded: 60_000, verified: 60_000, kept: 0, done: false });
    assert.equal(await refundedAnywhere(), false);

    const over = await desk.refund(desk.ann, booking.id, 40_001);
    assert.equal(over.status, 422, 'never more than is held');
    assert.equal((await desk.refund(desk.ann, booking.id, 40_000)).status, 200);
    assert.equal(await refundedAnywhere(), false, 'recorded is not returned');
    assert.notEqual(await shown(), 'REFUNDED');
    const second = (await lines(booking.id))[1]!;
    assert.equal((await desk.verify(desk.ben, second.id)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 0, due: 100_000, recorded: 100_000, verified: 100_000, kept: 0, done: true });
    const seen = await desk.seenBy(member.token, booking.reference);
    assert.equal(seen.payment.paymentStatus, 'REFUNDED');
    assert.match(seen.payment.paymentStatusLabel, /100,000 returned on /);
    const told = (await notices(booking.userId)).filter((row) => row.title.startsWith('Money returned'));
    assert.equal(told.length, 2, 'one notice per checked refund');
    // The books keep both transfers as their own lines, with maker and checker.
    assert.deepEqual((await lines(booking.id)).map((line) => [line.amount, line.status, line.createdById, line.verifiedById]), [[60_000, 'VERIFIED', desk.ann.id, desk.ben.id], [40_000, 'VERIFIED', desk.ann.id, desk.ben.id]]);
  });

  test('closing with a part refund: the team’s own screens do not call it refunded while the rest is owed', async () => {
    const { booking, departure, member } = await desk.paidBooking();
    assert.equal((await desk.refund(desk.ann, booking.id, 70_000, { cancel: true })).status, 200);
    assert.equal((await fresh(booking.id)).status, 'REFUNDED', 'stored as Task 1 stores it');
    const get = async (path: string) => (await desk.api.request('GET', path, { token: desk.owner })).body;
    const list = (await get(`/cc/applications?q=${booking.reference}`)).items[0];
    const page = (await get(`/cc/departures/${departure.id}`)).departure.bookings.find((row: { id: string }) => row.id === booking.id);
    const person = (await get(`/cc/people/members/${booking.userId}`)).bookings.find((row: { id: string }) => row.id === booking.id);
    const old = (await get(`/admin/bookings?q=${booking.reference}&pageSize=100`)).items.find((row: { reference: string }) => row.reference === booking.reference);
    assert.deepEqual([list.shownStatus, page?.shownStatus, person.status, old?.status], ['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);
    assert.equal(list.refundDue.toSend, 30_000);
    for (const view of (await desk.seenBy(member.token, booking.reference)).all) assert.notEqual(view.status, 'REFUNDED');
  });

  test('two people sending the same money at once record it once', async () => {
    const { booking } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    const version = (await fresh(booking.id)).updatedAt.toISOString();
    const answers = await Promise.all([desk.ann, desk.ben, desk.ann, desk.ben].map((who) => desk.refund(who, booking.id, 100_000, { version })));
    assert.deepEqual(codes(answers).filter((code) => code === 200), [200], codes(answers).join());
    assert.equal((await lines(booking.id)).length, 1);
    assert.equal((await figures(booking.id)).recorded, 100_000);
  });

  test('three checkers at once verify it once; a check and a refusal at once end as exactly one of them', async () => {
    const cat = await desk.staffWith('owed-cat');
    const one = await desk.paidBooking();
    await desk.refund(desk.ann, one.booking.id, 100_000, { cancel: true });
    const line = (await lines(one.booking.id))[0]!;
    await Promise.all([desk.ben, cat, desk.ben].map((who) => desk.verify(who, line.id)));
    assert.deepEqual(await figures(one.booking.id), { held: 0, due: 100_000, recorded: 100_000, verified: 100_000, kept: 0, done: true });

    for (let round = 0; round < 3; round += 1) {
      const { booking } = await desk.paidBooking();
      await desk.refund(desk.ann, booking.id, 100_000, { cancel: true });
      const row = (await lines(booking.id))[0]!;
      const answers = await Promise.all([desk.verify(desk.ben, row.id), desk.reject(cat, row.id)]);
      assert.equal(answers.filter((r) => r.status === 200).length, 1, codes(answers).join());
      const status = (await lines(booking.id))[0]!.status;
      const now = await figures(booking.id);
      assert.deepEqual([now.held, now.verified, now.done], status === 'VERIFIED' ? [0, 100_000, true] : [100_000, 0, false]);
    }
  });
});

describe('a refund that did not arrive, or was entered by mistake', () => {
  test('a second person refuses it with a reason: the money is held and owed again, the line stays in the books, its reference can be used once more', async () => {
    const { booking, member } = await desk.paidBooking();
    const reference = `OUT${uniq()}`;
    await desk.refund(desk.ann, booking.id, 100_000, { cancel: true, reference });
    const line = (await lines(booking.id))[0]!;
    assert.equal((await desk.api.request('POST', `/cc/finance/transactions/${line.id}/reject`, { token: desk.ben.token, body: {} })).status, 422, 'a reason is needed');
    const r = await desk.reject(desk.ben, line.id, 'The number was wrong, nothing arrived');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const kept = (await lines(booking.id))[0]!;
    assert.deepEqual([kept.status, kept.amount, kept.reference, kept.rejectedById, kept.rejectReason, kept.verifiedById], ['CANCELLED', 100_000, reference, desk.ben.id, 'The number was wrong, nothing arrived', null]);
    assert.deepEqual(await figures(booking.id), { held: 100_000, due: 100_000, recorded: 0, verified: 0, kept: 0, done: false });
    const seen = await desk.seenBy(member.token, booking.reference);
    for (const view of seen.all) assert.equal(view.status, 'CANCELLED');
    assert.match(seen.payment.paymentStatusLabel, /owed back to you/);
    const row = (await desk.list(desk.ben, `?q=${booking.reference}`)).body.items[0];
    assert.ok(row.states.includes('REJECTED') && row.states.includes('DUE'), row.states.join());
    assert.ok((await notices(desk.ann.id)).some((notice) => notice.title === `Refund refused · ${booking.reference}`), 'the recorder is told');
    assert.equal((await desk.reject(desk.ben, line.id)).status, 409, 'once');
    assert.equal((await desk.verify(desk.ben, line.id)).status === 200, false, 'a refused line cannot come back');
    const again = await desk.refund(desk.ann, booking.id, 100_000, { reference });
    assert.equal(again.status, 200, JSON.stringify(again.body));
  });

  test('the recorder can take back their own entry; nobody can do it with too few permissions, or on their own booking, or once it is verified', async () => {
    const { booking } = await desk.paidBooking();
    await desk.refund(desk.ann, booking.id, 100_000, { cancel: true });
    const line = (await lines(booking.id))[0]!;
    const viewer = await desk.staffWith('owed-viewer', ['bookings.view', 'bookings.edit', 'finance.view', 'finance.create']);
    assert.equal((await desk.reject(viewer, line.id)).status, 403);
    assert.equal((await desk.reject(desk.ann, line.id)).status, 200);
    assert.match((await audits(line.id)).at(-1)!.summary, /^Took back their own entry/);
    await desk.refund(desk.ann, booking.id, 100_000);
    const next = (await lines(booking.id))[1]!;
    await prisma.booking.update({ where: { id: booking.id }, data: { userId: desk.ben.id } });
    assert.equal((await desk.reject(desk.ben, next.id)).status, 403, 'not on their own booking');
    await prisma.booking.update({ where: { id: booking.id }, data: { userId: booking.userId } });
    assert.equal((await desk.verify(desk.ben, next.id)).status, 200);
    assert.equal((await desk.reject(desk.ben, next.id)).status, 409);
    assert.equal((await figures(booking.id)).done, true);
  });
});

describe('keeping some under the cancellation terms', () => {
  const propose = (staff: { token: string }, id: string, over: Record<string, unknown> = {}) => desk.api.request('POST', `/cc/refunds-due/${id}/reductions`, { token: staff.token, body: { amount: 30_000, currency: 'TZS', reason: WHY, terms: TERMS, ...over } });
  const settle = (staff: { token: string }, entryId: string, action: string, note?: string) => desk.api.request('POST', `/cc/refunds-due/reductions/${entryId}/decision`, { token: staff.token, body: { action, note } });

  test('needs a reason, the terms and a second person; until then everything stays owed', async () => {
    const { booking, member } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    const id = (await fresh(booking.id)).refundDue!.id;
    for (const missing of [{ reason: undefined }, { terms: undefined }, { terms: 'short' }, { amount: 0 }, { amount: 100_001 }, { currency: 'USD' }]) {
      assert.equal((await propose(desk.ann, id, missing)).status, 422, JSON.stringify(missing));
    }
    const r = await propose(desk.ann, id);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await propose(desk.ben, id, { amount: 10_000 })).body.error.code, 'proposal_waiting');
    assert.equal((await figures(booking.id)).due, 100_000, 'a proposal changes nothing');
    const entry = (await fresh(booking.id)).refundDue!.entries.at(-1)!;
    assert.equal((await settle(desk.ann, entry.id, 'approve')).body.error.code, 'maker_checker');
    const low = await desk.staffWith('owed-low', ['bookings.view', 'bookings.edit', 'finance.view', 'finance.create']);
    assert.equal((await settle(low, entry.id, 'approve')).status, 403);
    const done = await Promise.all([settle(desk.ben, entry.id, 'approve'), settle(desk.ben, entry.id, 'approve'), settle(desk.ben, entry.id, 'reject', WHY)]);
    assert.equal(done.filter((answer) => answer.status === 200).length, 1, codes(done).join());
    const saved = (await fresh(booking.id)).refundDue!.entries.at(-1)!;
    if (saved.status === 'APPROVED') {
      assert.deepEqual(await figures(booking.id), { held: 100_000, due: 70_000, recorded: 0, verified: 0, kept: 30_000, done: false });
      assert.match((await notices(booking.userId)).at(-1)!.body, /30,000 is kept under this trip’s cancellation terms/);
      assert.equal((await desk.seenBy(member.token, booking.reference)).payment.moneyBack.kept, 30_000);
    }
    assert.deepEqual([saved.createdById, saved.decidedById, saved.reason, saved.terms], [desk.ann.id, desk.ben.id, WHY, TERMS]);
    assert.ok(JSON.parse((await audits(booking.id)).at(-1)!.after!).terms, 'the audit entry has the terms');
  });

  test('refused or taken back: still owed in full, and another can be proposed; all of it kept is never called "Refunded"', async () => {
    const { booking, member } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    const id = (await fresh(booking.id)).refundDue!.id;
    const last = async () => (await fresh(booking.id)).refundDue!.entries.at(-1)!;
    await propose(desk.ann, id);
    assert.equal((await settle(desk.ben, (await last()).id, 'reject')).status, 422, 'a refusal says why');
    assert.equal((await settle(desk.ben, (await last()).id, 'reject', WHY)).status, 200);
    await propose(desk.ann, id);
    assert.equal((await settle(desk.ben, (await last()).id, 'withdraw')).status, 403);
    assert.equal((await settle(desk.ann, (await last()).id, 'withdraw')).status, 200);
    assert.equal((await figures(booking.id)).due, 100_000);
    await propose(desk.ann, id, { amount: 100_000 });
    assert.equal((await settle(desk.ben, (await last()).id, 'approve')).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 100_000, due: 0, recorded: 0, verified: 0, kept: 100_000, done: true });
    for (const view of (await desk.seenBy(member.token, booking.reference)).all) assert.equal(view.status, 'CANCELLED');
    // Two people agreed; giving it back after all is always possible, and reopens it.
    assert.equal((await desk.refund(desk.ann, booking.id, 100_000)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 0, due: 100_000, recorded: 100_000, verified: 0, kept: 0, done: false });
  });

  test('approving and sending everything at the same moment never keeps money that has gone', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { booking } = await desk.paidBooking();
      await desk.decide(desk.ann, booking.id, 'cancel');
      const due = (await fresh(booking.id)).refundDue!;
      await propose(desk.ann, due.id);
      const entry = (await fresh(booking.id)).refundDue!.entries.at(-1)!;
      await Promise.all([settle(desk.ben, entry.id, 'approve'), desk.refund(desk.ann, booking.id, 100_000)]);
      const now = await figures(booking.id);
      assert.ok(now.held >= now.due - now.recorded + now.kept, JSON.stringify(now));
      assert.equal(now.held + now.recorded, 100_000);
    }
  });
});

describe('the list, and debts that nothing can hide', () => {
  test('views, counts, search and totals per currency; overdue is only a label', async () => {
    const { booking } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    await prisma.refundDue.update({ where: { bookingId: booking.id }, data: { dueBy: new Date(Date.now() - 86_400_000) } });
    const inView = async (view: string) => (await desk.list(desk.ben, `?view=${view}&q=${booking.reference}`)).body.items.length;
    assert.deepEqual([await inView('open'), await inView('due'), await inView('overdue'), await inView('checking'), await inView('resolved')], [1, 1, 1, 0, 0]);
    const all = await desk.list(desk.ben);
    assert.ok(all.body.counts.overdue >= 1 && all.body.totals.toSend.TZS >= 100_000);
    assert.equal((await figures(booking.id)).recorded, 0, 'being overdue sends and records nothing');
    const board = await desk.api.request('GET', '/cc/overview', { token: desk.ben.token });
    assert.ok(board.body.money.refundsDue.overdue >= 1);
    const nosy = await desk.staffWith('owed-nosy', ['bookings.view', 'bookings.edit']);
    assert.equal((await desk.list(nosy)).status, 403);
    assert.equal((await desk.api.request('GET', '/cc/refunds-due')).status, 401);
  });

  test('changing the booking’s status, archiving the trip, editing or deleting the trip leaves the debt standing', async () => {
    const { booking, departure } = await desk.paidBooking();
    await desk.decide(desk.ann, booking.id, 'cancel');
    for (const action of ['approve', 'confirm', 'complete', 'cancel', 'decline']) assert.equal((await desk.decide(desk.ben, booking.id, action)).status, 422, action);
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'COMPLETED' } });
    await prisma.trip.update({ where: { id: departure.tripId }, data: { status: 'ARCHIVED', basePrice: 1 } });
    assert.equal((await desk.list(desk.ben, `?q=${booking.reference}`)).body.items[0].toSend, 100_000);
    await assert.rejects(prisma.booking.delete({ where: { id: booking.id } }), 'the database refuses to delete a booking that has a debt');
    const line = (await lines(booking.id, 'INCOME'))[0]!;
    assert.equal((await desk.api.request('POST', `/cc/finance/transactions/${line.id}/cancel`, { token: desk.ben.token, body: { reason: WHY } })).status, 422);
    assert.equal((await figures(booking.id)).due, 100_000);
  });

  test('added by hand on an older closed or a finished booking: once per form, with a reason, never more than is held, not on an open one', async () => {
    const { booking } = await desk.paidBooking();
    const owe = async (staff: { token: string }, over: Record<string, unknown> = {}) => desk.api.request('POST', `/cc/applications/${booking.id}/owe`, { token: staff.token, body: { amount: 25_000, currency: 'TZS', reason: WHY, version: (await fresh(booking.id)).updatedAt.toISOString(), ...over } });
    assert.equal((await owe(desk.ann)).body.error.code, 'booking_open');
    // As an older booking was left: closed, paid, and nothing says it is owed.
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', paymentStatus: 'CANCELLED' } });
    assert.equal((await owe(desk.ann, { reason: 'x' })).status, 422);
    assert.equal((await owe(desk.ann, { amount: 100_001 })).status, 422);
    const version = (await fresh(booking.id)).updatedAt.toISOString();
    const answers = await Promise.all([owe(desk.ann, { version }), owe(desk.ben, { version }), owe(desk.ann, { version })]);
    assert.equal(answers.filter((r) => r.status === 201).length, 1, codes(answers).join());
    assert.equal((await figures(booking.id)).due, 25_000);
    const page = await desk.api.request('GET', `/cc/refunds-due/${(await fresh(booking.id)).refundDue!.id}`, { token: desk.ben.token });
    assert.match(page.body.entries[0].by, /^Staff owed-/);
    assert.equal(page.body.entries[0].reason, WHY);
  });

  test('an older closed booking with money on it: the first refund makes the whole of what is held owed, not only what was sent', async () => {
    const { booking } = await desk.paidBooking();
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', paymentStatus: 'CANCELLED' } });
    assert.equal((await desk.refund(desk.ann, booking.id, 40_000)).status, 200);
    assert.deepEqual(await figures(booking.id), { held: 60_000, due: 100_000, recorded: 40_000, verified: 0, kept: 0, done: false });
  });
});
