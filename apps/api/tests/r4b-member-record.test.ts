import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';
import { TERMS, WHY, fresh } from './moneyOwed';

/**
 * Repair 4 part B, step 3: the member record (GET /cc/people/members/:id).
 *  B6  trip money is shown as the money panel, built from the Task 2 figures: received, returned (checked),
 *      refund being checked, still owed to the member, kept under agreed terms, still to be paid. Per currency.
 *  B7  trip amounts need bookings or finance view, ticket amounts events or finance view; without them the
 *      answer carries no amounts at all (decision 6).
 *  B13 only records tied to the account are shown and counted; guest records with the same email or phone
 *      are listed apart and never counted; another account's records never appear.
 */

let d: Desk;
let admin: Staff;
const ROLES = ['General Admin', 'Moderator', 'Travel Manager', 'Gaming Manager', 'Community Manager', 'Customer Support'] as const;
const EXPECTED: Record<(typeof ROLES)[number], { trips: boolean; tickets: boolean }> = {
  'General Admin': { trips: true, tickets: true },
  Moderator: { trips: false, tickets: false },
  'Travel Manager': { trips: true, tickets: false },
  'Gaming Manager': { trips: false, tickets: false },
  'Community Manager': { trips: false, tickets: false },
  'Customer Support': { trips: true, tickets: true },
};
const staff: Partial<Record<string, Staff>> = {};

before(async () => {
  d = await openAccessDesk();
  admin = await d.withRole('mr-general', roleNamed('General Admin').permissions);
  for (const name of ROLES) staff[name] = await d.withRole(`mr-${name.replace(/\s/g, '-').toLowerCase()}`, roleNamed(name).permissions);
  staff.membersOnly = await d.withRole('mr-members-only', ['members.view']);
  staff.finance = await d.withRole('mr-finance', roleNamed('Finance Manager').permissions);
});
after(async () => {
  await d.api.close();
});

type Line = { currency: string; received: number; unchecked: number; returned: number; checking: number; owed: number; kept: number; toPay: number };
const record = async (who: { token: string }, userId: string) => {
  const r = await d.api.request('GET', `/cc/people/members/${userId}`, { token: who.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const tripLine = async (bookingId: string, who: { token: string } = admin): Promise<Line> => {
  const booking = await fresh(bookingId);
  const body = await record(who, booking.userId);
  const row = body.bookings.find((b: { id: string }) => b.id === bookingId);
  assert.ok(row, 'the booking is on its own member record');
  assert.ok(row.money, `the booking carries the money panel: ${JSON.stringify(row)}`);
  await assertBooks(row.money, { bookingId });
  return row.money;
};
const only = (line: Line) => {
  const { currency: _c, ...figures } = line;
  void _c;
  return figures;
};

/** Every figure is the books' own: income lines, refund lines and the debt row, each amount in one row only. */
async function assertBooks(line: Line, where: { bookingId?: string; registrationId?: string }) {
  const tx = await prisma.financeTransaction.findMany({ where });
  const sum = (type: string, statuses: string[]) => tx.filter((t) => t.type === type && statuses.includes(t.status)).reduce((total, t) => total + t.amount, 0);
  assert.equal(line.received, sum('INCOME', ['PENDING', 'VERIFIED']), 'received = income lines in the books');
  assert.equal(line.unchecked, sum('INCOME', ['PENDING']), 'not checked yet = income lines Finance has not checked');
  assert.equal(line.returned, sum('REFUND', ['VERIFIED']), 'returned = refund lines checked by a second person');
  assert.equal(line.checking, sum('REFUND', ['PENDING']), 'being checked = refund lines waiting for a second person');
  const due = where.bookingId ? (await fresh(where.bookingId)).refundDue : (await prisma.refundDue.findUnique({ where: { registrationId: where.registrationId! } }));
  assert.equal(line.owed, due ? due.amountDue - due.amountRecorded : 0, 'owed = the debt row, less what was sent');
  assert.equal(line.kept, due?.amountRetained ?? 0, 'kept = the debt row');
  assert.ok(line.received - line.returned - line.checking - line.owed - line.kept >= 0, 'no amount is counted twice');
}

const tripRefund = async (who: Staff, id: string, amount: number) => {
  const now = await fresh(id);
  const r = await d.api.request('POST', `/cc/applications/${id}/refund`, { token: who.token, body: { amount, currency: now.currency, method: 'MOBILE_MONEY', reference: `OUT${uniq()}`, reason: WHY, cancel: false, version: now.updatedAt.toISOString() } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (await prisma.financeTransaction.findMany({ where: { bookingId: id, type: 'REFUND' }, orderBy: { createdAt: 'desc' }, take: 1 }))[0]!;
};
const cancelTrip = async (id: string) => assert.equal((await d.decide(d.ann, id, 'cancel')).status, 200);
async function keepOnTrip(id: string, amount: number) {
  const due = (await fresh(id)).refundDue!;
  const asked = await d.api.request('POST', `/cc/refunds-due/${due.id}/reductions`, { token: d.ann.token, body: { amount, currency: due.currency, reason: WHY, terms: TERMS } });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const agreed = await d.api.request('POST', `/cc/refunds-due/reductions/${asked.body.proposal.id}/decision`, { token: d.ben.token, body: { action: 'approve' } });
  assert.equal(agreed.status, 200, JSON.stringify(agreed.body));
}

describe('B6: trip money on the member record', () => {
  test('a deposit: received and still to pay, labelled as not yet checked by Finance', async () => {
    const { booking } = await d.paidBooking({ price: 100_000, deposit: 30_000, paid: 30_000 });
    assert.deepEqual(only(await tripLine(booking.id)), { received: 30_000, unchecked: 30_000, returned: 0, checking: 0, owed: 0, kept: 0, toPay: 70_000 });
  });

  test('full payment, checked by Finance: nothing to pay, nothing unchecked', async () => {
    const { booking } = await d.paidBooking({ price: 100_000 });
    const income = (await prisma.financeTransaction.findMany({ where: { bookingId: booking.id, type: 'INCOME' } }))[0]!;
    assert.equal((await d.verify(d.ben, income.id)).status, 200);
    assert.deepEqual(only(await tripLine(booking.id)), { received: 100_000, unchecked: 0, returned: 0, checking: 0, owed: 0, kept: 0, toPay: 0 });
  });

  test('cancelled after paying: the whole amount is owed back, nothing is still to pay', async () => {
    const { booking } = await d.paidBooking({ price: 100_000 });
    await cancelTrip(booking.id);
    assert.deepEqual(only(await tripLine(booking.id)), { received: 100_000, unchecked: 100_000, returned: 0, checking: 0, owed: 100_000, kept: 0, toPay: 0 });
  });

  test('a partial refund waiting to be checked, then checked by a second person', async () => {
    const { booking } = await d.paidBooking({ price: 100_000 });
    await cancelTrip(booking.id);
    const line = await tripRefund(d.ann, booking.id, 40_000);
    const waiting = await tripLine(booking.id);
    assert.deepEqual([waiting.received, waiting.returned, waiting.checking, waiting.owed, waiting.toPay], [100_000, 0, 40_000, 60_000, 0]);
    assert.equal((await d.verify(d.ben, line.id)).status, 200);
    const checked = await tripLine(booking.id);
    assert.deepEqual([checked.received, checked.returned, checked.checking, checked.owed, checked.toPay], [100_000, 40_000, 0, 60_000, 0]);
  });

  test('a refund rejected in Finance: the money is owed again and nothing is being checked', async () => {
    const { booking } = await d.paidBooking({ price: 100_000 });
    await cancelTrip(booking.id);
    const line = await tripRefund(d.ann, booking.id, 40_000);
    assert.equal((await d.reject(d.ben, line.id)).status, 200);
    const now = await tripLine(booking.id);
    assert.deepEqual([now.received, now.returned, now.checking, now.owed], [100_000, 0, 0, 100_000]);
  });

  test('an amount kept under agreed terms, approved by a second person', async () => {
    const { booking } = await d.paidBooking({ price: 100_000 });
    await cancelTrip(booking.id);
    await keepOnTrip(booking.id, 30_000);
    const now = await tripLine(booking.id);
    assert.deepEqual([now.received, now.kept, now.owed, now.returned, now.toPay], [100_000, 30_000, 70_000, 0, 0]);
  });

  test('two currencies: one summary each, never added together, and the summary equals its lines', async () => {
    const { member, booking } = await d.paidBooking({ price: 100_000 });
    const usd = await d.event({ price: 5_000, currency: 'USD' });
    const ticket = await d.buy(usd, 1, { member });
    await d.ok(d.pay(ticket.id, 20, { currency: 'USD' }));
    const body = await record(admin, member.id);
    assert.deepEqual(body.summary.map((s: Line) => s.currency).sort(), ['TZS', 'USD']);
    const tzs = body.summary.find((s: Line) => s.currency === 'TZS');
    const usdSum = body.summary.find((s: Line) => s.currency === 'USD');
    assert.equal(tzs.received, body.bookings.find((b: { id: string }) => b.id === booking.id).money.received);
    assert.deepEqual([usdSum.received, usdSum.toPay], [2_000, 3_000]);
    const tickets = body.registrations.find((r: { id: string }) => r.id === ticket.id);
    await assertBooks(tickets.money, { registrationId: ticket.id });
  });

  test('a deleted account: amounts and references stay, names and contacts do not', async () => {
    const { member, booking } = await d.paidBooking({ price: 100_000 });
    await cancelTrip(booking.id);
    await prisma.user.update({ where: { id: member.id }, data: { phone: '+255700123987' } });
    const gone = await d.api.request('POST', '/me/delete-account', { token: member.token, body: { password: 'TestPass-123', confirm: 'DELETE' } });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    const body = await record(admin, member.id);
    const row = body.bookings.find((b: { id: string }) => b.id === booking.id);
    assert.equal(row.reference, booking.reference);
    assert.deepEqual([row.money.received, row.money.owed], [100_000, 100_000]);
    const text = JSON.stringify(body);
    assert.ok(!text.includes(member.email) && !text.includes('+255700123987'), 'no name or contact of the deleted account');
  });
});

describe('B7: who sees amounts', () => {
  let member: { id: string };
  before(async () => {
    const paid = await d.paidBooking({ price: 100_000 });
    member = paid.member;
    const event = await d.event({ price: 30_000 });
    const ticket = await d.buy(event, 1, { member: paid.member });
    await d.ok(d.pay(ticket.id, 10_000));
  });
  const AMOUNT_KEYS = ['totalAmount', 'amountPaid', 'paymentStatus', 'money', 'figures', 'amountDue', 'currentValue', 'currency'];

  for (const name of ROLES) {
    test(`${name}: trip amounts ${EXPECTED[name].trips ? 'shown' : 'hidden'}, ticket amounts ${EXPECTED[name].tickets ? 'shown' : 'hidden'}`, async () => {
      const body = await record(staff[name]!, member.id);
      assert.deepEqual(body.amounts, EXPECTED[name]);
      assert.equal(body.bookings.length, 1, 'the trip line is still listed');
      assert.equal(body.registrations.length, 1, 'the ticket line is still listed');
      for (const key of AMOUNT_KEYS) {
        assert.equal(key in body.bookings[0], EXPECTED[name].trips && ['totalAmount', 'paymentStatus', 'money'].includes(key), `trip ${key}`);
        assert.equal(key in body.registrations[0], EXPECTED[name].tickets && ['amountDue', 'currentValue', 'money'].includes(key), `ticket ${key}`);
      }
      const shownCurrencies = body.summary.length;
      assert.equal(shownCurrencies, EXPECTED[name].trips || EXPECTED[name].tickets ? 1 : 0);
      if (EXPECTED[name].trips && !EXPECTED[name].tickets) assert.equal(body.summary[0].received, 100_000, 'the summary counts only the amounts this person may see');
    });
  }

  test('members view alone: the record opens with no amounts at all', async () => {
    const body = await record(staff.membersOnly!, member.id);
    assert.deepEqual(body.amounts, { trips: false, tickets: false });
    assert.deepEqual(body.summary, []);
    assert.ok(!JSON.stringify(body).includes('100000'), 'no amount anywhere in the answer');
  });

  test('Finance Manager still cannot open member records (unchanged, left to Part C)', async () => {
    const r = await d.api.request('GET', `/cc/people/members/${member.id}`, { token: staff.finance!.token });
    assert.equal(r.status, 403);
  });

  test('recording rights: only booking staff record payments', async () => {
    const { booking } = await d.paidBooking({ price: 100_000, paid: 10_000 });
    const pay = (who: Staff) => d.api.request('POST', `/cc/applications/${booking.id}/payments`, { token: who.token, body: { amount: 1_000, currency: 'TZS', method: 'MOBILE_MONEY', reference: `MR${uniq()}` } });
    assert.equal((await pay(staff.Moderator!)).status, 403, 'a moderator still cannot record a payment');
    // Repair 4 Part C (A-16, decision 3): Customer Support became read-only for bookings and money.
    assert.equal((await pay(staff['Customer Support']!)).status, 403, 'customer support is read-only');
    assert.equal((await pay(staff['Travel Manager']!)).status, 200, 'a travel manager still can');
  });
});

describe('B13: matching by account only', () => {
  test('another member typing this member’s email and phone: never on this record', async () => {
    const a = await d.api.register('mr-a');
    const phone = `+2557${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await prisma.user.update({ where: { id: a.id }, data: { phone } });
    const b = await d.api.register('mr-b');
    const event = await d.event({ price: 10_000 });
    const bought = await d.api.request('POST', `/community/events/${event.slug}/register`, { token: b.token, body: { ticketId: event.tickets[0]!.id, quantity: 3, name: 'Sample Holder', phone, email: a.email } });
    assert.equal(bought.status, 201, JSON.stringify(bought.body));
    await prisma.enquiry.create({ data: { reference: `ENQ-MR${uniq()}`.toUpperCase(), type: 'ROOM', subjectType: 'PLACE', subjectTitle: 'Sample hotel', name: 'Sample B', phone, email: null, message: 'Two nights please', userId: b.id } });
    const body = await record(admin, a.id);
    assert.deepEqual(body.registrations, [], 'B’s purchase is not on A’s record');
    assert.deepEqual(body.enquiries, [], 'B’s enquiry is not on A’s record');
    assert.deepEqual(body.possiblySame, { registrations: [], enquiries: [] }, 'records of another account are not even possibly A');
    assert.deepEqual(body.summary, [], 'and A owes nothing');
  });

  test('a guest record with the same email: listed apart as possibly the same person, never counted', async () => {
    const a = await d.api.register('mr-guest');
    const event = await d.event({ price: 10_000 });
    const mine = await d.buy(event, 1, { member: a });
    const other = await d.event({ price: 10_000 });
    const guest = await d.buy(other, 2);
    await prisma.eventRegistration.update({ where: { id: guest.id }, data: { userId: null, email: a.email } });
    const enquiry = await prisma.enquiry.create({ data: { reference: `ENQ-MRG${uniq()}`.toUpperCase(), type: 'ROOM', subjectType: 'PLACE', subjectTitle: 'Sample hotel', name: 'Sample guest', phone: '+255700000999', email: a.email, message: 'One night', userId: null } });
    const body = await record(admin, a.id);
    assert.deepEqual(body.registrations.map((r: { id: string }) => r.id), [mine.id], 'own records are shown');
    assert.deepEqual(body.possiblySame.registrations.map((r: { id: string }) => r.id), [guest.id]);
    assert.deepEqual(body.possiblySame.enquiries.map((r: { id: string }) => r.id), [enquiry.id]);
    assert.equal(body.summary.length, 1);
    assert.equal(body.summary[0].toPay, 10_000, 'only A’s own ticket is counted');
  });

  test('a returning member with the same email and phone does not see the deleted account’s records', async () => {
    const old = await d.api.register('mr-return');
    const phone = `+2557${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await prisma.user.update({ where: { id: old.id }, data: { phone } });
    const event = await d.event({ price: 10_000 });
    const bought = await d.api.request('POST', `/community/events/${event.slug}/register`, { token: old.token, body: { ticketId: event.tickets[0]!.id, quantity: 1, name: 'Sample Holder', phone, email: old.email } });
    assert.equal(bought.status, 201, JSON.stringify(bought.body));
    assert.equal((await d.api.request('POST', '/me/delete-account', { token: old.token, body: { password: 'TestPass-123', confirm: 'DELETE' } })).status, 200);
    const again = await d.api.request('POST', '/auth/register', { body: { name: 'Sample Returning', email: old.email, password: 'TestPass-123', accountType: 'TRAVELER', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10' } });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    await prisma.user.update({ where: { id: again.body.user.id }, data: { phone } });
    const body = await record(admin, again.body.user.id);
    assert.deepEqual(body.registrations, []);
    assert.deepEqual(body.possiblySame, { registrations: [], enquiries: [] });
    assert.deepEqual(body.summary, []);
  });
});
