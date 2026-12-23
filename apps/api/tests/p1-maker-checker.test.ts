import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toMajor } from '@enhakkore/shared';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi, refundForm } from './helpers';

/**
 * P-2 (owner's option A): maker-checker for booking and ticket money.
 *
 * Before the fix (audit sec-final-payments "EXPLOIT"): a staff member with
 * only bookings.edit (no finance permission at all) recording a payment wrote
 * a VERIFIED ledger income line with createdById = verifiedById = themselves.
 *
 * Now: the booking or ticket is still confirmed at once, but the ledger line
 * (income or refund) is PENDING with the maker recorded, and only a DIFFERENT
 * person holding finance.edit + finance.publish can verify it, through the
 * existing finance flow. Verified totals count verified lines only; lines
 * awaiting the second check are shown apart. Amounts on booking-linked lines
 * stay locked.
 */

let api: Api;
let owner: string;
let ownerId: string;
let ownerReauth: string;
let tripId: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  ownerId = (await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } })).id;
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  tripId = (await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } })).id;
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

async function departure() {
  const start = new Date(Date.now() + (60 + Math.floor(Math.random() * 300)) * 86_400_000);
  return prisma.tripDate.create({ data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
}

async function application(prefix: string) {
  const dep = await departure();
  const member = await api.register(prefix);
  const r = await api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: dep.id, travellers: [{ fullName: 'P2 Traveller' }], contactPhone: '+255 700 333 444' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { member, booking: await prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } }), departure: dep };
}

const verify = (token: string, id: string, extra: Record<string, unknown> = {}) => api.request('PATCH', `/cc/finance/transactions/${id}`, { token, body: { status: 'VERIFIED', ...extra } });

describe('P-2: money recorded by one person is PENDING; the booking is still confirmed at once', () => {
  test('regression of the audit exploit: bookings.edit-only staff recording a payment no longer creates VERIFIED income (maker recorded, checker empty)', async () => {
    const { booking } = await application('p2man');
    const staff = await staffWith('p2-led', ['bookings.view', 'bookings.edit']);
    const r = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: staff.token, body: { amount: toMajor(booking.totalAmount, booking.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.', reference: `CASH${uniq()}` } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id } });
    assert.equal(line.status, 'PENDING');
    assert.equal(line.createdById, staff.id);
    assert.equal(line.verifiedById, null);
    assert.equal(line.verifiedAt, null);
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(after.status, 'CONFIRMED', 'the place is confirmed as soon as payment is recorded (option A)');
    assert.equal(after.amountPaid, booking.totalAmount);
  });

  test('receipt approval, ticket payment and refund each write a PENDING line with the maker', async () => {
    const { member, booking } = await application('p2rcpt');
    const staff = await staffWith('p2-rc', ['bookings.view', 'bookings.edit', 'events.view', 'events.edit', 'finance.create']);
    const sub = await api.request('POST', `/community/applications/${booking.reference}/receipts`, { token: member.token, body: { amount: booking.totalAmount, methodName: 'M-Pesa', transactionRef: `MP${uniq()}`, acceptedTerms: true } });
    assert.equal(sub.status, 201);
    const rid = (await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: sub.body.reference } })).id;
    const ok = await api.request('POST', `/cc/receipts/${rid}/decision`, { token: staff.token, body: { action: 'approve' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.booking.status, 'CONFIRMED');
    const income = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id, type: 'INCOME' } });
    assert.deepEqual([income.status, income.createdById, income.verifiedById], ['PENDING', staff.id, null]);

    const refund = await api.request('POST', `/cc/applications/${booking.id}/refund`, { token: staff.token, body: await refundForm(booking.id, { amount: 1 }) });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    const back = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id, type: 'REFUND' } });
    assert.deepEqual([back.status, back.createdById, back.verifiedById, back.verifiedAt], ['PENDING', staff.id, null, null]);

    const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
    const slug = `p2-evt-${uniq()}`;
    const event = await prisma.event.create({ data: { slug, title: 'P2 event', description: 'x', startsAt: new Date(Date.now() + 9 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity: 20 } });
    const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 1000, currency: 'TZS', active: true, capacity: 20 } });
    const buyer = await api.register('p2tk');
    const reg = await api.request('POST', `/community/events/${slug}/register`, { token: buyer.token, body: { ticketId: ticket.id, quantity: 1, name: 'P2 Buyer', phone: '+255713055501' } });
    assert.ok([200, 201].includes(reg.status), JSON.stringify(reg.body));
    const registration = await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: event.id, userId: buyer.id } });
    const paid = await api.request('POST', `/cc/registrations/${registration.id}/payments`, { token: staff.token, body: { amount: 1000, method: 'MOBILE_MONEY', reference: `TK${uniq()}` } });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.status, 'CONFIRMED', 'the ticket is confirmed at once');
    const tline = await prisma.financeTransaction.findFirstOrThrow({ where: { registrationId: registration.id } });
    assert.deepEqual([tline.status, tline.createdById, tline.verifiedById], ['PENDING', staff.id, null]);
  });
});

describe('P-2: verification by a second person', () => {
  test('the maker cannot verify their own line, even holding every finance permission (403 maker_checker)', async () => {
    const { booking } = await application('p2self');
    const maker = await staffWith('p2-mk', ['bookings.view', 'bookings.edit', 'finance.*']);
    const r = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: maker.token, body: { amount: 1, method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id } });
    const self = await verify(maker.token, line.id);
    assert.equal(self.status, 403, JSON.stringify(self.body));
    assert.equal(self.body.error.code, 'maker_checker');
    assert.equal((await prisma.financeTransaction.findUniqueOrThrow({ where: { id: line.id } })).status, 'PENDING');
  });

  test('without finance permissions, or with finance.edit but not finance.publish, verification is refused', async () => {
    const { booking } = await application('p2perm');
    const maker = await staffWith('p2-mk2', ['bookings.view', 'bookings.edit']);
    await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: maker.token, body: { amount: 1, method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id } });
    const bookingsOnly = await staffWith('p2-bo', ['bookings.view', 'bookings.edit']);
    assert.equal((await verify(bookingsOnly.token, line.id)).status, 403);
    const editOnly = await staffWith('p2-fe', ['finance.view', 'finance.edit']);
    assert.equal((await verify(editOnly.token, line.id)).status, 403);
    const member = await api.register('p2nobody');
    assert.ok([401, 403].includes((await verify(member.token, line.id)).status));
    assert.equal((await prisma.financeTransaction.findUniqueOrThrow({ where: { id: line.id } })).status, 'PENDING');
  });

  test('a different finance user verifies it: checker and time recorded, audit names maker and checker; amount stays locked; once only', async () => {
    const { booking } = await application('p2ok');
    const maker = await staffWith('p2-mk3', ['bookings.view', 'bookings.edit']);
    const checker = await staffWith('p2-ck', ['finance.view', 'finance.edit', 'finance.publish']);
    await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: maker.token, body: { amount: 2, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id } });
    const locked = await verify(checker.token, line.id, { amount: 999 });
    assert.equal(locked.status, 422, 'figures on a booking-linked line cannot be changed');
    const ok = await verify(checker.token, line.id);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const row = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: line.id } });
    assert.equal(row.status, 'VERIFIED');
    assert.equal(row.createdById, maker.id);
    assert.equal(row.verifiedById, checker.id);
    assert.ok(row.verifiedAt && row.verifiedAt.getTime() >= row.createdAt.getTime());
    assert.equal(row.amount, line.amount);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'transactions', entityId: line.id, actorId: checker.id }, orderBy: { createdAt: 'desc' } });
    const detail = JSON.parse(entry.after ?? '{}');
    assert.equal(detail.makerId, maker.id);
    assert.equal(detail.checkerId, checker.id);
    assert.ok(detail.makerAt && detail.checkerAt);
    const again = await verify(owner, line.id);
    assert.ok([409, 422].includes(again.status), String(again.status));
    assert.equal((await prisma.financeTransaction.findUniqueOrThrow({ where: { id: line.id } })).verifiedById, checker.id);
  });

  test('a finance user cannot verify money on their own booking; two checkers at once verify it once', async () => {
    const checker = await staffWith('p2-own', ['finance.view', 'finance.edit', 'finance.publish']);
    const dep = await departure();
    const applied = await api.request('POST', '/community/trips/apply', { token: checker.token, body: { departureId: dep.id, travellers: [{ fullName: 'Checker Self' }], contactPhone: '+255 700 333 444' } });
    assert.equal(applied.status, 201, JSON.stringify(applied.body));
    const own = await prisma.booking.findUniqueOrThrow({ where: { reference: applied.body.reference } });
    await api.request('POST', `/cc/applications/${own.id}/payments`, { token: owner, body: { amount: 1, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: own.id } });
    const r = await verify(checker.token, line.id);
    assert.equal(r.status, 403);
    // Two other checkers at the same moment.
    const c1 = await staffWith('p2-c1', ['finance.view', 'finance.edit', 'finance.publish']);
    const c2 = await staffWith('p2-c2', ['finance.view', 'finance.edit', 'finance.publish']);
    const results = await Promise.all([verify(c1.token, line.id), verify(c2.token, line.id)]);
    assert.equal(results.filter((x) => x.status === 200).length, 1, results.map((x) => x.status).join(','));
    const row = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: line.id } });
    assert.ok([c1.id, c2.id].includes(row.verifiedById!));
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'transactions', entityId: line.id, after: { contains: '"checkerId"' } } }), 1);
    void ownerId;
  });
});

describe('P-2: honest totals', () => {
  test('verified totals exclude lines awaiting the second check; they are reported apart and move over once verified', async () => {
    const { booking } = await application('p2rep');
    const maker = await staffWith('p2-mk4', ['bookings.view', 'bookings.edit']);
    const year = new Date().getUTCFullYear();
    const reportBefore = (await api.request('GET', `/cc/finance/reports?year=${year}`, { token: owner })).body;
    await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: maker.token, body: { amount: 7, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
    const line = await prisma.financeTransaction.findFirstOrThrow({ where: { bookingId: booking.id } });
    const cur = line.currency;
    const mid = (await api.request('GET', `/cc/finance/reports?year=${year}`, { token: owner })).body;
    assert.equal(mid.totals.income[cur] ?? 0, reportBefore.totals.income[cur] ?? 0, 'pending income is not in verified totals');
    assert.equal((mid.awaitingCheck.income[cur] ?? 0) - (reportBefore.awaitingCheck.income[cur] ?? 0), line.amount);
    assert.ok(mid.awaitingCheck.count >= 1);
    const list = await api.request('GET', `/cc/finance/transactions?status=PENDING&pageSize=200`, { token: owner });
    assert.ok(list.body.items.some((row: any) => row.id === line.id && row.awaitingSecondCheck === true));
    assert.ok(list.body.totals.every((row: any) => row.status === 'PENDING'));
    const dash = await api.request('GET', '/cc/overview', { token: owner });
    assert.equal(dash.status, 200);
    assert.ok(Array.isArray(dash.body.money.incomeAwaitingCheck));
    const dep = await api.request('GET', `/cc/departures/${booking.tripDateId}`, { token: owner });
    assert.equal(dep.body.finance.income[cur] ?? 0, 0);
    assert.equal(dep.body.finance.incomeAwaitingCheck[cur], line.amount);

    assert.equal((await verify(owner, line.id)).status, 200);
    const end = (await api.request('GET', `/cc/finance/reports?year=${year}`, { token: owner })).body;
    assert.equal((end.totals.income[cur] ?? 0) - (reportBefore.totals.income[cur] ?? 0), line.amount);
    assert.equal(end.awaitingCheck.income[cur] ?? 0, reportBefore.awaitingCheck.income[cur] ?? 0);
  });

  test('existing VERIFIED lines are left as they are, and hand-recorded lines keep their maker-checker flow', async () => {
    const legacy = await prisma.financeTransaction.create({ data: { type: 'INCOME', date: new Date(), amount: 100, currency: 'TZS', category: 'TRIP_BOOKING', status: 'VERIFIED', createdById: ownerId, verifiedById: ownerId, verifiedAt: new Date() } });
    const maker = await staffWith('p2-hand', ['finance.view', 'finance.create', 'finance.edit', 'finance.publish']);
    const created = await api.request('POST', '/cc/finance/transactions', { token: maker.token, body: { type: 'EXPENSE', date: new Date().toISOString().slice(0, 10), amount: 5, currency: 'TZS', division: 'TRAVEL', category: 'TRANSPORT', status: 'VERIFIED' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'PENDING');
    assert.equal((await verify(maker.token, created.body.id)).status, 403);
    assert.equal((await verify(owner, created.body.id)).status, 200);
    const still = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.equal(still.status, 'VERIFIED');
  });
});
