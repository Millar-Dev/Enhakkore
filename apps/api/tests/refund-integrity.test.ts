import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';
import { paymentGateway, setSimulatedPaymentsOverride } from '../src/services/payments';

/**
 * Refunds recorded by the team (repair 1).
 *
 * A refund here is a record of money a person has already sent back; nothing
 * on this route moves money. It used to need no proof, was saved in separate
 * steps (books first, then the booking, then the audit entry, which could
 * fail silently), and on a closed booking it saved the refund and then
 * answered "already closed", so staff recorded it a second time.
 *
 * What must hold:
 *  - bank, mobile-money and card refunds carry the outgoing transaction
 *    reference, cash ones a written note; every refund has a reason;
 *  - the money, the booking, the seats and the audit entry are saved together
 *    or not at all;
 *  - one refund is recorded once, whoever presses and however many at a time;
 *  - seats go back once, and only when the booking was still open;
 *  - the record stays "awaiting a second check" until another person verifies it.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const REASON = 'Traveller could not get leave from work';
const NOTE = 'Handed over at the Dar es Salaam office, signed for by the traveller';
const isPostgres = /^postgres/.test(process.env.DATABASE_URL ?? '');

let ann: { id: string; token: string };
let ben: { id: string; token: string };

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  const permissions = ['bookings.view', 'bookings.edit', 'finance.view', 'finance.create', 'finance.edit', 'finance.publish', 'finance.delete'];
  ann = await staffWith('refund-ann', permissions);
  ben = await staffWith('refund-ben', permissions);
});
after(async () => {
  await api.close();
});

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, token: await api.login(email, password) };
}

const fresh = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id }, include: { departure: true } });

/** A paid, confirmed booking for two on a departure of its own. */
async function paidBooking(options: { currency?: string; price?: number; paid?: number; travellers?: number } = {}) {
  const { currency = 'TZS', price = 100_000, travellers = 2 } = options;
  const model = await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } });
  const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = model;
  void _id; void _c; void _u;
  const trip = await prisma.trip.create({ data: { ...copy, slug: `refund-${uniq()}`, title: 'Refund test trip', currency, basePrice: price, depositAmount: null, priceTiers: '[]' } });
  const start = new Date(Date.now() + 90 * 86_400_000);
  const departure = await prisma.tripDate.create({ data: { tripId: trip.id, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
  const member = await api.register('refund');
  const r = await api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: departure.id, travellers: Array.from({ length: travellers }, (_, i) => ({ fullName: `Sample Traveller ${i + 1}` })), contactPhone: '+255 700 333 888' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = await prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } });
  const cents = ['TZS'].includes(currency) ? 1 : 100;
  const paid = options.paid ?? row.totalAmount;
  const incoming = `IN${uniq()}`;
  const pay = await api.request('POST', `/cc/applications/${row.id}/payments`, { token: owner, body: { amount: paid / cents, currency, method: 'MOBILE_MONEY', reference: incoming } });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  return { member, incoming, booking: await fresh(row.id) };
}

/** What the refund form sends: the page it was opened on is identified by `version`. */
async function refundBody(id: string, over: Record<string, unknown> = {}) {
  const now = await fresh(id);
  return { amount: 20_000, currency: 'TZS', method: 'MOBILE_MONEY', reference: `OUT${uniq()}`, reason: REASON, cancel: false, version: now.updatedAt.toISOString(), ...over };
}
const refund = (token: string, id: string, body: Record<string, unknown>) => api.request('POST', `/cc/applications/${id}/refund`, { token, body });
const lines = (bookingId: string) => prisma.financeTransaction.findMany({ where: { bookingId, type: 'REFUND' }, orderBy: { createdAt: 'asc' } });
const refundAudits = async (bookingId: string) =>
  (await prisma.auditLog.findMany({ where: { entityType: 'applications', entityId: bookingId, action: 'finance' } })).filter((row) => /refund/i.test(row.summary));

describe('what a refund must carry', () => {
  test('bank, mobile money and card need the outgoing reference; cash needs a written note; every refund a reason. Nothing is saved without them', async () => {
    const { booking } = await paidBooking();
    const cases: [string, Record<string, unknown>, string][] = [
      ['mobile money, no reference', { reference: undefined }, 'reference'],
      ['bank, blank reference', { method: 'BANK_TRANSFER', reference: '   ' }, 'reference'],
      ['card, no reference', { method: 'CARD', reference: undefined }, 'reference'],
      ['a reference too short to be one', { reference: 'x1' }, 'reference'],
      ['cash, no note', { method: 'CASH', reference: undefined }, 'note'],
      ['cash, a note that says nothing', { method: 'CASH', reference: undefined, note: 'ok' }, 'note'],
      ['another method, no note', { method: 'OTHER', reference: undefined }, 'note'],
      ['no reason', { reason: undefined }, 'reason'],
      ['blank reason', { reason: '  ' }, 'reason'],
      ['no method', { method: undefined }, 'method'],
      ['no currency', { currency: undefined }, 'currency'],
      ['no say on the booking', { cancel: undefined }, 'cancel'],
    ];
    for (const [name, over, field] of cases) {
      const r = await refund(ann.token, booking.id, await refundBody(booking.id, over));
      assert.equal(r.status, 422, `${name}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      assert.ok(r.body.error.fields?.[field], `${name}: names the field — ${JSON.stringify(r.body.error)}`);
    }
    const after = await fresh(booking.id);
    assert.deepEqual([after.amountPaid, after.status, after.departure.seatsBooked], [200_000, 'CONFIRMED', 2]);
    assert.equal((await lines(booking.id)).length, 0);
    assert.equal((await refundAudits(booking.id)).length, 0);
  });

  test('the currency must be the booking’s, and cents are kept: $50.50 back is $50.50 in the books', async () => {
    const { booking } = await paidBooking({ currency: 'USD', price: 25_000, travellers: 1 });
    const wrong = await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 50, currency: 'TZS' }));
    assert.equal(wrong.status, 422, JSON.stringify(wrong.body));
    assert.equal(wrong.body.error.code, 'currency_mismatch');
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 50.505, currency: 'USD' }))).status, 422);
    assert.equal((await lines(booking.id)).length, 0);
    const ok = await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 50.5, currency: 'USD' }));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const [line] = await lines(booking.id);
    assert.deepEqual([line!.amount, line!.currency], [5_050, 'USD']);
    assert.equal((await fresh(booking.id)).amountPaid, 19_950);
  });

  test('never more than was paid', async () => {
    const { booking } = await paidBooking();
    const r = await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 200_001 }));
    assert.equal(r.status, 422);
    assert.equal((await fresh(booking.id)).amountPaid, 200_000);
  });
});

describe('what a refund records', () => {
  test('the books line, the booking and the audit entry agree, and the refund waits for another person’s check', async () => {
    const { booking } = await paidBooking();
    const body = await refundBody(booking.id, { note: 'Sent from the office till number' });
    const r = await refund(ann.token, booking.id, body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = await lines(booking.id);
    assert.equal(rows.length, 1);
    const line = rows[0]!;
    assert.deepEqual([line.amount, line.currency, line.paymentMethod, line.reference], [20_000, 'TZS', 'MOBILE_MONEY', body.reference]);
    // Recorded, not verified: it does not count as paid back until someone else checks it.
    assert.deepEqual([line.status, line.createdById, line.verifiedById, line.verifiedAt], ['PENDING', ann.id, null, null]);
    assert.match(line.notes ?? '', new RegExp(REASON));
    assert.match(line.notes ?? '', /office till number/);
    assert.deepEqual(r.body.refunds.map((row: any) => [row.id, row.amount, row.currency, row.method, row.reference, row.status]), [[line.id, 20_000, 'TZS', 'MOBILE_MONEY', body.reference, 'PENDING']]);
    assert.equal(r.body.amountPaid, 180_000);

    const entries = await refundAudits(booking.id);
    assert.equal(entries.length, 1);
    const entry = entries[0]!;
    assert.deepEqual([entry.actorId, entry.sensitive], [ann.id, true]);
    assert.doesNotMatch(entry.summary, /\brefunded\b|paid back|completed/i, 'the summary does not claim the money arrived');
    assert.deepEqual(JSON.parse(entry.before!), { status: 'CONFIRMED', amountPaid: 200_000 });
    assert.deepEqual(JSON.parse(entry.after!), {
      status: 'CONFIRMED', amountPaid: 180_000, amount: 20_000, currency: 'TZS', method: 'MOBILE_MONEY', reference: body.reference, note: 'Sent from the office till number',
      reason: REASON, bookingAction: 'left_open', seatsReleased: 0, ledgerId: line.id, ledgerStatus: 'PENDING',
      refundDueId: line.refundDueId,
    });

    // The recorder cannot be the checker; someone else can.
    const verify = (token: string) => api.request('PATCH', `/cc/finance/transactions/${line.id}`, { token, body: { status: 'VERIFIED' } });
    assert.equal((await verify(ann.token)).status, 403);
    assert.equal((await verify(ben.token)).status, 200);
    const list = await api.request('GET', `/cc/applications?q=${booking.reference}`, { token: ben.token });
    assert.equal(list.body.items[0].refunds[0].status, 'VERIFIED');
  });

  test('a cash refund keeps its written note in the books and the audit entry', async () => {
    const { booking } = await paidBooking();
    const r = await refund(ann.token, booking.id, await refundBody(booking.id, { method: 'CASH', reference: undefined, note: NOTE }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [line] = await lines(booking.id);
    assert.deepEqual([line!.paymentMethod, line!.reference], ['CASH', null]);
    assert.ok(line!.notes!.includes(NOTE) && line!.notes!.includes(REASON));
    const detail = JSON.parse((await refundAudits(booking.id))[0]!.after ?? '{}');
    assert.deepEqual([detail.method, detail.reference, detail.note, detail.reason], ['CASH', null, NOTE, REASON]);
  });

  test('if the audit entry cannot be written, nothing is: no refund, no change to the booking, no seats back', async () => {
    const { booking } = await paidBooking();
    const body = await refundBody(booking.id, { amount: 200_000, cancel: true });
    // A database that refuses this one audit row.
    if (isPostgres) {
      await prisma.$executeRawUnsafe(`CREATE FUNCTION refuse_audit() RETURNS trigger AS $$ BEGIN IF NEW."entityId" = '${booking.id}' THEN RAISE EXCEPTION 'audit refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
      await prisma.$executeRawUnsafe('CREATE TRIGGER refuse_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION refuse_audit()');
    } else {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER refuse_audit BEFORE INSERT ON "AuditLog" WHEN NEW."entityId" = '${booking.id}' BEGIN SELECT RAISE(ABORT, 'audit refused'); END`);
    }
    let r;
    try {
      r = await refund(ann.token, booking.id, body);
    } finally {
      await prisma.$executeRawUnsafe(isPostgres ? 'DROP TRIGGER refuse_audit ON "AuditLog"' : 'DROP TRIGGER refuse_audit');
      if (isPostgres) await prisma.$executeRawUnsafe('DROP FUNCTION refuse_audit()');
    }
    assert.ok(r.status >= 400, `answered ${r.status}: a refund without its audit entry must not look saved — ${JSON.stringify(r.body)}`);
    const after = await fresh(booking.id);
    assert.deepEqual([after.amountPaid, after.status, after.departure.seatsBooked, (await lines(booking.id)).length], [200_000, 'CONFIRMED', 2, 0]);
    // The same form then works, once.
    assert.equal((await refund(ann.token, booking.id, body)).status, 200);
    assert.equal((await lines(booking.id)).length, 1);
  });
});

describe('the booking and its seats', () => {
  test('closing the booking with the refund releases the seats once and takes the traveller out of the trip group', async () => {
    const { booking, member } = await paidBooking();
    const group = await prisma.conversation.findUnique({ where: { tripDateId: booking.tripDateId } });
    if (group) assert.equal(await prisma.conversationMember.count({ where: { conversationId: group.id, userId: member.id } }), 1);
    const body = await refundBody(booking.id, { amount: 200_000, cancel: true });
    const r = await refund(ann.token, booking.id, body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.paymentStatus, after.amountPaid, after.departure.seatsBooked], ['REFUNDED', 'REFUNDED', 0, 0]);
    assert.ok(after.cancelledAt);
    assert.equal(after.cancelReason, REASON);
    if (group) assert.equal(await prisma.conversationMember.count({ where: { conversationId: group.id, userId: member.id } }), 0);
    const detail = JSON.parse((await refundAudits(booking.id))[0]!.after ?? '{}');
    assert.deepEqual([detail.bookingAction, detail.seatsReleased, detail.status], ['closed_and_seats_released', 2, 'REFUNDED']);
    // Pressing again on the same page changes nothing.
    const again = await refund(ann.token, booking.id, body);
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal((await fresh(booking.id)).departure.seatsBooked, 0);
    assert.equal((await lines(booking.id)).length, 1);
  });

  test('the traveller is told "Refunded" only once a second person has checked it, also by app versions from before this rule', async () => {
    const { booking, member } = await paidBooking();
    const saved = await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 200_000, cancel: true }));
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const seen = async () => {
      const get = async (path: string) => (await api.request('GET', path, { token: member.token })).body;
      const own = (rows: { reference: string }[]) => rows.find((row) => row.reference === booking.reference) as Record<string, unknown> | undefined;
      const payment = await get(`/community/applications/${booking.reference}/payment`);
      const page = await get(`/community/applications/${booking.reference}`);
      const list = own(await get('/community/applications'));
      const trips = own((await get('/account/trips')).items);
      const own2 = await get(`/bookings/${booking.reference}`);
      const mine = own((await get('/bookings?pageSize=50')).items);
      // An installed older app knows no `refundPending`: it words the plain statuses itself.
      const statuses = [payment.status, page.status, list?.status, trips?.status, own2.status, mine?.status];
      const paymentStatuses = [payment.paymentStatus, page.paymentStatus, list?.paymentStatus];
      return { label: payment.paymentStatusLabel, trips: trips?.statusLabel, pending: [payment.refundPending, page.refundPending, list?.refundPending], statuses, paymentStatuses };
    };
    const checking = 'Refund recorded, being checked';
    const waiting = { trips: checking, pending: [true, true, true], statuses: Array(6).fill('CANCELLED'), paymentStatuses: Array(3).fill('REFUND_RECORDED') };
    assert.deepEqual(await seen(), { label: checking, ...waiting });
    // An older app shows this label as it comes, so it comes in the traveller's language.
    await prisma.user.update({ where: { id: booking.userId }, data: { locale: 'sw' } });
    assert.deepEqual(await seen(), { label: 'Marejesho ya fedha yamehifadhiwa na yanasubiri uhakiki.', ...waiting });
    await prisma.user.update({ where: { id: booking.userId }, data: { locale: 'en' } });
    // What is stored, and what the team sees, is unchanged.
    assert.equal((await fresh(booking.id)).status, 'REFUNDED');
    const verified = await api.request('PATCH', `/cc/finance/transactions/${(await lines(booking.id))[0]!.id}`, { token: ben.token, body: { status: 'VERIFIED' } });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.deepEqual(await seen(), { label: 'Refunded', trips: 'Refunded', pending: [false, false, false], statuses: Array(6).fill('REFUNDED'), paymentStatuses: Array(3).fill('REFUNDED') });
  });

  test('leaving the booking open keeps the place, the seats and the status', async () => {
    const { booking } = await paidBooking();
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id))).status, 200);
    const after = await fresh(booking.id);
    assert.deepEqual([after.status, after.paymentStatus, after.departure.seatsBooked, after.amountPaid], ['CONFIRMED', booking.paymentStatus, 2, 180_000]);
  });

  for (const [status, action] of [['CANCELLED', 'cancel'], ['DECLINED', 'decline'], ['COMPLETED', 'complete']] as const) {
    test(`a refund on a ${status.toLowerCase()} booking is recorded and answered as recorded; status and seats stay as they were`, async () => {
      const { booking } = await paidBooking();
      if (status === 'DECLINED') await prisma.booking.update({ where: { id: booking.id }, data: { status: 'PENDING_PAYMENT' } });
      const closed = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action, reason: 'Closed for the test' } });
      assert.equal(closed.status, 200, JSON.stringify(closed.body));
      const before = await fresh(booking.id);
      assert.equal(before.status, status);
      // `cancel: true` is what the old page sent by default.
      const r = await refund(ann.token, booking.id, await refundBody(booking.id, { amount: 200_000, cancel: true }));
      assert.equal(r.status, 200, `the refund was saved, so it must not be reported as an error: ${JSON.stringify(r.body)}`);
      const after = await fresh(booking.id);
      assert.deepEqual([after.status, after.paymentStatus, after.cancelReason, after.departure.seatsBooked], [before.status, before.paymentStatus, before.cancelReason, before.departure.seatsBooked]);
      assert.equal(after.amountPaid, 0);
      assert.equal((await lines(booking.id)).length, 1);
      const detail = JSON.parse((await refundAudits(booking.id))[0]!.after ?? '{}');
      assert.deepEqual([detail.bookingAction, detail.seatsReleased, detail.status], ['already_closed', 0, status]);
    });
  }
});

describe('one refund, recorded once', () => {
  test('the same outgoing reference is refused a second time, on any booking, written any way, under any method', async () => {
    const a = await paidBooking();
    const b = await paidBooking();
    const first = await refund(ann.token, a.booking.id, await refundBody(a.booking.id, { reference: `Out-77 ${a.booking.reference}` }));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const same = `out77${a.booking.reference.toLowerCase()}`;
    for (const [id, over] of [[a.booking.id, {}], [b.booking.id, {}], [b.booking.id, { method: 'BANK_TRANSFER' }]] as const) {
      const r = await refund(ben.token, id, await refundBody(id, { reference: same, ...over }));
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.error.code, 'refund_already_recorded');
      assert.match(r.body.error.message, new RegExp(a.booking.reference), 'says where it is recorded');
    }
    assert.equal((await fresh(a.booking.id)).amountPaid, 180_000);
    assert.equal((await fresh(b.booking.id)).amountPaid, 200_000);
    assert.equal((await lines(b.booking.id)).length, 0);
  });

  test('a refund recorded before references were checked still counts, and the money that came in is not proof of money sent out', async () => {
    const { booking, incoming } = await paidBooking();
    const old = `OLD${uniq()}`;
    await prisma.financeTransaction.create({ data: { type: 'REFUND', date: new Date(), amount: 1_000, currency: 'TZS', category: 'REFUND', reference: old, bookingId: booking.id, status: 'PENDING' } });
    const r = await refund(ann.token, booking.id, await refundBody(booking.id, { reference: old }));
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'refund_already_recorded');
    const paidIn = await refund(ann.token, booking.id, await refundBody(booking.id, { reference: incoming }));
    assert.equal(paidIn.status, 422, JSON.stringify(paidIn.body));
    assert.ok(paidIn.body.error.fields.reference);
    assert.equal((await fresh(booking.id)).amountPaid, 200_000);
  });

  test('two people recording the same refund at the same moment: one is saved, the other is told, and nothing doubles', async () => {
    // Ten rounds, because a race lost once in ten would still be a double refund.
    for (let round = 0; round < 10; round += 1) {
      const { booking } = await paidBooking();
      // Half cash (no reference to tell them apart), half with each person's own typing of the reference.
      const cash = round % 2 === 0;
      const body = (who: string) => refundBody(booking.id, { amount: 100_000, cancel: true, ...(cash ? { method: 'CASH', reference: undefined, note: `${NOTE} (${who})` } : { reference: `OUT-${who}-${uniq()}` }) });
      const [one, two] = [await body('ann'), await body('ben')];
      const answers = await Promise.all([refund(ann.token, booking.id, one), refund(ben.token, booking.id, two)]);
      const after = await fresh(booking.id);
      assert.equal((await lines(booking.id)).length, 1, `round ${round}: one line in the books (answers ${answers.map((r) => r.status)}, still paid ${after.amountPaid})`);
      assert.deepEqual([after.amountPaid, after.status, after.departure.seatsBooked], [100_000, 'REFUNDED', 0], `round ${round}`);
      assert.equal((await refundAudits(booking.id)).length, 1, `round ${round}: one audit entry`);
      assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409], `round ${round}: ${JSON.stringify(answers.map((r) => r.body.error ?? 'saved'))}`);
      const refused = answers.find((r) => r.status === 409)!;
      assert.equal(refused.body.error.code, 'refund_conflict');
      assert.match(refused.body.error.message, /nothing new was recorded/i, 'says plainly that this one was not recorded');
    }
  });

  test('a page opened before a colleague recorded the refund cannot record it again', async () => {
    const { booking } = await paidBooking();
    const stale = await refundBody(booking.id, { method: 'CASH', reference: undefined, note: NOTE });
    assert.equal((await refund(ann.token, booking.id, stale)).status, 200);
    const again = await refund(ben.token, booking.id, stale);
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal((await fresh(booking.id)).amountPaid, 180_000);
    // Having seen the first refund, a second genuine one is allowed.
    assert.equal((await refund(ben.token, booking.id, { ...stale, version: (await fresh(booking.id)).updatedAt.toISOString() })).status, 200);
    assert.equal((await lines(booking.id)).length, 2);
  });

  test('one reference used for two bookings at the same moment is recorded on one of them', async () => {
    for (let round = 0; round < 5; round += 1) {
      const [a, b] = [await paidBooking(), await paidBooking()];
      const reference = `BOTH${uniq()}`;
      const [one, two] = [await refundBody(a.booking.id, { reference }), await refundBody(b.booking.id, { reference, method: 'BANK_TRANSFER' })];
      const answers = await Promise.all([refund(ann.token, a.booking.id, one), refund(ben.token, b.booking.id, two)]);
      assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409], JSON.stringify(answers.map((r) => r.body.error ?? 'saved')));
      const total = (await lines(a.booking.id)).length + (await lines(b.booking.id)).length;
      assert.equal(total, 1, `round ${round}`);
      assert.equal((await fresh(a.booking.id)).amountPaid + (await fresh(b.booking.id)).amountPaid, 380_000);
    }
  });

  test('a refund that closes the booking and a cancellation at the same moment give the seats back once', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { booking } = await paidBooking();
      const body = await refundBody(booking.id, { amount: 200_000, cancel: true });
      const [r, c] = await Promise.all([
        refund(ann.token, booking.id, body),
        api.request('POST', `/cc/applications/${booking.id}/decision`, { token: ben.token, body: { action: 'cancel', reason: 'Traveller asked to cancel' } }),
      ]);
      const after = await fresh(booking.id);
      assert.equal(after.departure.seatsBooked, 0, `round ${round}: released once (${r.status}, ${c.status})`);
      const recorded = (await lines(booking.id)).length;
      // Whatever the order, the answer matches what was saved.
      assert.equal(recorded, r.status === 200 ? 1 : 0, `round ${round}: ${r.status} with ${recorded} line(s)`);
      assert.equal(after.amountPaid, recorded ? 0 : 200_000);
      assert.ok(['REFUNDED', 'CANCELLED'].includes(after.status));
    }
  });
});

describe('refund lines typed straight into Finance', () => {
  const line = (over: Record<string, unknown> = {}) => ({ type: 'REFUND', date: '2026-12-01', amount: 5_000, currency: 'TZS', division: 'OTHER', category: 'REFUND', ...over });
  const post = (token: string, body: Record<string, unknown>) => api.request('POST', '/cc/finance/transactions', { token, body });
  const patch = (token: string, id: string, body: Record<string, unknown>) => api.request('PATCH', `/cc/finance/transactions/${id}`, { token, body });

  /** As refunds were saved before they needed proof: no method, reference or note. */
  const legacy = (over: Record<string, unknown> = {}) =>
    prisma.financeTransaction.create({ data: { type: 'REFUND', date: new Date('2026-11-02T12:00:00Z'), amount: 5_000, currency: 'TZS', division: 'OTHER', category: 'REFUND', status: 'PENDING', createdById: ann.id, ...over } });

  test('need the same evidence, when recorded and when edited', async () => {
    for (const [over, field] of [[{}, 'paymentMethod'], [{ paymentMethod: 'BANK_TRANSFER' }, 'reference'], [{ paymentMethod: 'CASH' }, 'notes']] as const) {
      const r = await post(ann.token, line(over));
      assert.equal(r.status, 422, JSON.stringify(r.body).slice(0, 200));
      assert.ok(r.body.error.fields[field], JSON.stringify(r.body.error));
    }
    const cash = await post(ann.token, line({ paymentMethod: 'CASH', notes: NOTE }));
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    assert.equal((await patch(ann.token, cash.body.id, { notes: '' })).status, 422, 'the note cannot be taken away');
    assert.equal((await patch(ann.token, cash.body.id, { paymentMethod: 'MOBILE_MONEY' })).status, 422, 'a new method needs its own evidence');
    assert.equal((await patch(ann.token, cash.body.id, { notes: `${NOTE}. Receipt book page 12.` })).status, 200);
    // An income line cannot be turned into a refund without it either.
    const income = await post(ann.token, line({ type: 'INCOME', category: 'OTHER_INCOME' }));
    if (income.status === 201) assert.equal((await patch(ann.token, income.body.id, { type: 'REFUND', category: 'REFUND' })).status, 422);
    // Income and expenses are not touched by the rule.
    assert.equal((await post(ann.token, line({ type: 'EXPENSE', category: 'TRANSPORT' }))).status, 201);
  });

  test('no way round it: not as a cancelled line, a verified one, an expense or an old refund with new figures', async () => {
    // Recorded as cancelled, then brought back.
    const parked = await post(ann.token, line({ status: 'CANCELLED' }));
    assert.equal(parked.status, 201, JSON.stringify(parked.body));
    for (const status of ['PENDING', 'VERIFIED']) assert.equal((await patch(ben.token, parked.body.id, { status })).status, 422, status);
    // Asked for as already verified.
    assert.equal((await post(ann.token, line({ status: 'VERIFIED' }))).status, 422);
    // An expense turned into a refund.
    const expense = await post(ann.token, line({ type: 'EXPENSE', category: 'TRANSPORT' }));
    assert.equal((await patch(ann.token, expense.body.id, { type: 'REFUND', category: 'REFUND' })).status, 422);
    // An old refund without proof, reused for another amount, currency or day.
    const old = await legacy();
    for (const over of [{ amount: 9_000 }, { currency: 'USD', amount: 90 }, { date: '2026-12-20' }, { division: 'TRAVEL' }]) {
      const r = await patch(ann.token, old.id, over);
      assert.equal(r.status, 422, `${JSON.stringify(over)}: ${JSON.stringify(r.body).slice(0, 200)}`);
    }
    const same = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: old.id } });
    assert.deepEqual([same.amount, same.currency, same.division], [old.amount, old.currency, old.division]);
    // With its proof it can be corrected.
    assert.equal((await patch(ann.token, old.id, { amount: 9_000, paymentMethod: 'BANK_TRANSFER', reference: `FIX${uniq()}` })).status, 200);
  });

  test('two edits at the same moment cannot leave a refund without proof', async () => {
    for (let round = 0; round < 6; round += 1) {
      const row = await post(ann.token, line({ paymentMethod: 'BANK_TRANSFER', reference: `RACE${uniq()}`, notes: NOTE }));
      assert.equal(row.status, 201, JSON.stringify(row.body));
      // Each is fine alone: cash with the note there is, and no note on a bank refund.
      const both = await Promise.all([patch(ann.token, row.body.id, { paymentMethod: 'CASH', reference: null }), patch(ann.token, row.body.id, { notes: null })]);
      assert.ok(both.every((r) => [200, 409, 422].includes(r.status)), JSON.stringify(both.map((r) => r.body)));
      const now = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: row.body.id } });
      assert.ok(now.paymentMethod === 'CASH' ? now.notes : now.reference, JSON.stringify(now));
    }
  });

  test('a refund from before the rule can still get its second check, and the audit trail says no proof was on file', async () => {
    const summaryOf = async (id: string) => (await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'transactions', entityId: id }, orderBy: { createdAt: 'desc' } })).summary;
    const { booking } = await paidBooking();
    for (const old of [await legacy(), await legacy({ bookingId: booking.id })]) {
      assert.equal((await patch(ann.token, old.id, { status: 'VERIFIED' })).status, 403, 'never by the person who recorded it');
      const r = await patch(ben.token, old.id, { status: 'VERIFIED' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(await summaryOf(old.id), /older refund, no proof on file/);
    }
    // One recorded now never carries that remark.
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id))).status, 200);
    const fresher = (await lines(booking.id)).at(-1)!;
    assert.equal((await patch(ben.token, fresher.id, { status: 'VERIFIED' })).status, 200);
    assert.doesNotMatch(await summaryOf(fresher.id), /no proof on file/);
  });

  test('share the duplicate check with refunds on bookings; a cancelled line frees its reference', async () => {
    const { booking } = await paidBooking();
    const reference = `FIN${uniq()}`;
    const typed = await post(ann.token, line({ paymentMethod: 'BANK_TRANSFER', reference }));
    assert.equal(typed.status, 201, JSON.stringify(typed.body));
    assert.equal((await post(ben.token, line({ paymentMethod: 'MOBILE_MONEY', reference: reference.toLowerCase() }))).status, 409);
    assert.equal((await refund(ben.token, booking.id, await refundBody(booking.id, { reference }))).status, 409);
    const cancelled = await api.request('POST', `/cc/finance/transactions/${typed.body.id}/cancel`, { token: ann.token, body: { reason: 'Typed twice by mistake' } });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal((await refund(ben.token, booking.id, await refundBody(booking.id, { reference }))).status, 200);
    // …and it cannot come back while the reference is in use elsewhere.
    assert.equal((await patch(ann.token, typed.body.id, { status: 'PENDING' })).status, 409);
  });

  test('the note on a booking’s refund can be added to, not erased', async () => {
    const { booking } = await paidBooking();
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id, { method: 'CASH', reference: undefined, note: NOTE }))).status, 200);
    const [row] = await lines(booking.id);
    for (const notes of ['', null, 'something else']) {
      const r = await patch(ben.token, row!.id, { notes });
      assert.equal(r.status, 422, JSON.stringify(r.body));
    }
    assert.equal((await patch(ben.token, row!.id, { notes: '', status: 'VERIFIED' })).status, 422);
    assert.equal((await patch(ben.token, row!.id, { notes: `${row!.notes}\nReceipt 14 filed.` })).status, 200);
    const after = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: row!.id } });
    assert.ok(after.notes!.includes(NOTE) && after.notes!.includes('Receipt 14'));
  });
});

describe('the older online-payment refund routes', () => {
  /** Runs `body` under production payment rules. */
  async function asProduction(body: () => Promise<void>) {
    setSimulatedPaymentsOverride(false);
    try {
      await body();
    } finally {
      setSimulatedPaymentsOverride(null);
    }
  }
  const everything = async (id: string) => ({
    booking: await prisma.booking.findUniqueOrThrow({ where: { id } }),
    payments: await prisma.payment.findMany({ where: { bookingId: id }, orderBy: { createdAt: 'asc' } }),
    books: await prisma.financeTransaction.findMany({ where: { bookingId: id }, orderBy: { createdAt: 'asc' } }),
    seats: (await fresh(id)).departure.seatsBooked,
  });

  test('only the simulator is connected: a live gateway must first be brought under the refund rules', () => {
    // POST /admin/bookings/:id/refund and POST /bookings/:reference/cancel refund through the
    // gateway without the evidence, second check and books line the team's refunds have. That is
    // safe only while there is no gateway that moves money. If this fails, change them first.
    assert.equal(paymentGateway().name, 'mock');
    assert.equal(paymentGateway().isLive, false);
  });

  test('the team route changes nothing on a hand-checked payment, nor on an old simulated one', async () => {
    const { booking } = await paidBooking();
    await asProduction(async () => {
      for (const simulated of [false, true]) {
        if (simulated) await prisma.payment.updateMany({ where: { bookingId: booking.id }, data: { provider: 'mock', simulated: true, providerRef: `SIM${uniq()}` } });
        const before = await everything(booking.id);
        const r = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'Trying the old route' } });
        assert.equal(r.status, 422, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'manual_refund_required');
        assert.deepEqual(await everything(booking.id), before);
      }
      // Staff with only the refund permissions cannot reach it at all.
      assert.equal((await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: ann.token, body: {} })).status, 403);
    });
  });

  test('a traveller cancelling a part-paid application is not told it was refunded, and no refund is recorded', async () => {
    const { booking, member } = await paidBooking({ paid: 50_000 });
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'PENDING_PAYMENT' } });
    await asProduction(async () => {
      const r = await api.request('POST', `/bookings/${booking.reference}/cancel`, { token: member.token, body: {} });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual([r.body.refunded, r.body.refundDue, r.body.booking.status], [false, true, 'CANCELLED']);
    });
    const now = await everything(booking.id);
    assert.equal(now.booking.amountPaid, 50_000, 'the money still shows as held');
    assert.deepEqual(now.payments.map((row) => row.status), ['SUCCEEDED']);
    assert.equal(now.books.filter((row) => row.type === 'REFUND').length, 0);
    // Giving it back still goes through the form, with its proof.
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id, { reference: undefined }))).status, 422);
    assert.equal((await refund(ann.token, booking.id, await refundBody(booking.id))).status, 200);
  });
});
