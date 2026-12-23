import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_ROLES, hasPermission, toMajor } from '@enhakkore/shared';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * P-3: confirming a booking or registration with no payment.
 *
 * Before the fix (audit sec-final-payments "INFO"): any staff member with
 * bookings.edit (or events.edit) could confirm an application or registration
 * with nothing paid, alone, with no reason.
 *
 * Now: when no recorded payment covers the deposit (or the amount due), the
 * confirmation needs the new permission bookings.confirm_unpaid — held by
 * default only by the Owner and the Super Administrator (`*`), never through a
 * `bookings.*` wildcard — plus a written reason, which is stored and audited,
 * and finance staff are notified. Paid bookings confirm as before.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
let tripId: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const REASON = 'Complimentary place for the partner school teacher';

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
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

async function application(prefix: string, token?: string) {
  const start = new Date(Date.now() + (60 + Math.floor(Math.random() * 300)) * 86_400_000);
  const dep = await prisma.tripDate.create({ data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
  const member = token ? { token, id: '' } : await api.register(prefix);
  const r = await api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: dep.id, travellers: [{ fullName: 'P3 Traveller' }, { fullName: 'P3 Second' }], contactPhone: '+255 700 333 444' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference }, include: { trip: true } });
}

async function registration(prefix: string, token?: string) {
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  const slug = `p3-evt-${uniq()}`;
  const event = await prisma.event.create({ data: { slug, title: 'P3 event', description: 'x', startsAt: new Date(Date.now() + 9 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity: 20 } });
  const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 1000, currency: 'TZS', active: true, capacity: 20 } });
  const member = token ? { token } : await api.register(prefix);
  const r = await api.request('POST', `/community/events/${slug}/register`, { token: member.token, body: { ticketId: ticket.id, quantity: 1, name: 'P3 Buyer', phone: `+2557140${String(Math.floor(Math.random() * 90000) + 10000)}` } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  return prisma.eventRegistration.findUniqueOrThrow({ where: { reference: r.body.reference } });
}

const confirmApp = (token: string, id: string, reason?: string) =>
  api.request('POST', `/cc/applications/${id}/decision`, { token, body: { action: 'confirm', ...(reason !== undefined ? { reason } : {}) } });
const confirmReg = (token: string, id: string, reason?: string) =>
  api.request('POST', `/cc/registrations/${id}/status`, { token, body: { status: 'CONFIRMED', ...(reason !== undefined ? { reason } : {}) } });

describe('P-3: the permission', () => {
  test('bookings.confirm_unpaid: only `*` or an explicit grant holds it — a bookings.* wildcard does not; only Super Administrator has it by default', () => {
    assert.equal(hasPermission(['*'], 'bookings.confirm_unpaid'), true);
    assert.equal(hasPermission(['bookings.confirm_unpaid'], 'bookings.confirm_unpaid'), true);
    assert.equal(hasPermission(['bookings.*'], 'bookings.confirm_unpaid'), false);
    assert.equal(hasPermission(['bookings.*'], 'bookings.edit'), true);
    const holders = DEFAULT_ROLES.filter((role) => hasPermission(role.permissions, 'bookings.confirm_unpaid')).map((role) => role.name);
    assert.deepEqual(holders, ['Super Administrator']);
  });

  test('the owner can grant it in the role editor', async () => {
    const r = await api.request('POST', '/cc/people/roles', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { name: `Comp places ${uniq()}`, permissions: ['bookings.view', 'bookings.edit', 'bookings.confirm_unpaid'] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const roles = await api.request('GET', '/cc/people/roles', { token: owner });
    assert.ok(roles.body.special.some((item: any) => item.key === 'bookings.confirm_unpaid'));
  });
});

describe('P-3: confirming an application with nothing paid', () => {
  test('regression of the audit INFO: bookings.edit alone (or bookings.*) can no longer confirm an unpaid application', async () => {
    const booking = await application('p3info');
    const staff = await staffWith('p3-conf', ['bookings.view', 'bookings.edit']);
    const r = await confirmApp(staff.token, booking.id, REASON);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'confirm_unpaid_forbidden');
    const travel = await staffWith('p3-travel', ['trips.*', 'bookings.*']);
    assert.equal((await confirmApp(travel.token, booking.id, REASON)).status, 403);
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(after.status, 'APPLIED');
  });

  test('with the permission: a reason is required (400), then it confirms, stores and audits the reason, and tells finance', async () => {
    const booking = await application('p3ok');
    const staff = await staffWith('p3-comp', ['bookings.view', 'bookings.edit', 'bookings.confirm_unpaid']);
    const finance = await staffWith('p3-fin', ['finance.view']);
    const bystander = await staffWith('p3-by', ['events.view']);
    const none = await confirmApp(staff.token, booking.id);
    assert.equal(none.status, 400, JSON.stringify(none.body));
    assert.equal(none.body.error.code, 'reason_required');
    assert.equal((await confirmApp(staff.token, booking.id, 'free')).status, 400, 'too short');
    const ok = await confirmApp(staff.token, booking.id, REASON);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(after.status, 'CONFIRMED');
    assert.equal(after.amountPaid, 0);
    assert.match(after.adminNotes ?? '', new RegExp(REASON));
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'applications', entityId: booking.id, actorId: staff.id }, orderBy: { createdAt: 'desc' } });
    const detail = JSON.parse(entry.after ?? '{}');
    assert.equal(detail.status, 'CONFIRMED');
    assert.equal(detail.confirmedWithoutPayment, true);
    assert.equal(detail.reason, REASON);
    assert.match(entry.summary, /without payment/i);
    assert.equal(await prisma.notification.count({ where: { userId: finance.id, title: { contains: booking.reference } } }), 1, 'finance staff are told');
    assert.equal(await prisma.notification.count({ where: { userId: bystander.id, title: { contains: booking.reference } } }), 0);
  });

  test('the owner (`*`) can confirm unpaid with a reason; a deposit only partly paid still counts as unpaid', async () => {
    const booking = await application('p3owner');
    // Pay less than the deposit (recorded, not auto-confirmed).
    const deposit = booking.trip.depositAmount ? Math.min(booking.trip.depositAmount * booking.travellers, booking.totalAmount) : booking.totalAmount;
    assert.ok(deposit > 1);
    const pay = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: owner, body: { amount: toMajor(1, booking.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const staff = await staffWith('p3-part', ['bookings.view', 'bookings.edit']);
    assert.equal((await confirmApp(staff.token, booking.id, REASON)).status, 403);
    assert.equal((await confirmApp(owner, booking.id)).status, 400);
    assert.equal((await confirmApp(owner, booking.id, REASON)).status, 200);
  });

  test('a booking whose deposit is recorded still confirms with bookings.edit, no reason needed', async () => {
    const booking = await application('p3paid');
    const deposit = booking.trip.depositAmount ? Math.min(booking.trip.depositAmount * booking.travellers, booking.totalAmount) : booking.totalAmount;
    const pay = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: owner, body: { amount: toMajor(deposit, booking.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const staff = await staffWith('p3-paid', ['bookings.view', 'bookings.edit']);
    const r = await confirmApp(staff.token, booking.id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status, 'CONFIRMED');
  });

  test('the own-booking refusal still holds, even for the owner with a reason', async () => {
    const own = await application('p3own', owner);
    const r = await confirmApp(owner, own.id, REASON);
    assert.equal(r.status, 403);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: own.id } })).status, 'APPLIED');
    await api.request('POST', `/community/applications/${own.reference}/withdraw`, { token: owner });
  });

  test('a member cannot use the staff route at all', async () => {
    const booking = await application('p3mem');
    const member = await api.register('p3mem-other');
    assert.ok([401, 403].includes((await confirmApp(member.token, booking.id, REASON)).status));
  });
});

describe('P-3: confirming an event registration with nothing paid', () => {
  test('events.edit alone is refused; with the permission and a reason it confirms, audits and tells finance; a paid one confirms as before', async () => {
    const reg = await registration('p3reg');
    const events = await staffWith('p3-ev', ['events.view', 'events.edit']);
    const r1 = await confirmReg(events.token, reg.id, REASON);
    assert.equal(r1.status, 403, JSON.stringify(r1.body));
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: reg.id } })).status, 'PENDING_PAYMENT');

    const comp = await staffWith('p3-evc', ['events.view', 'events.edit', 'bookings.confirm_unpaid']);
    const finance = await staffWith('p3-fin2', ['finance.view']);
    assert.equal((await confirmReg(comp.token, reg.id)).status, 400);
    const ok = await confirmReg(comp.token, reg.id, REASON);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'CONFIRMED');
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'registrations', entityId: reg.id, actorId: comp.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(JSON.parse(entry.after ?? '{}').reason, REASON);
    assert.equal(await prisma.notification.count({ where: { userId: finance.id, title: { contains: reg.reference } } }), 1);

    const paid = await registration('p3regpaid');
    const pay = await api.request('POST', `/cc/registrations/${paid.id}/payments`, { token: owner, body: { amount: 1000, method: 'CASH', note: 'Paid in cash at the office desk.', confirmWhenPaid: false } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    assert.equal(pay.body.status, 'PENDING_PAYMENT');
    const ok2 = await confirmReg(events.token, paid.id);
    assert.equal(ok2.status, 200, JSON.stringify(ok2.body));
    assert.equal(ok2.body.status, 'CONFIRMED');

    // Cancelling needs no reason or special permission.
    const other = await registration('p3regcancel');
    assert.equal((await api.request('POST', `/cc/registrations/${other.id}/status`, { token: events.token, body: { status: 'CANCELLED' } })).status, 200);
  });

  test('own registration: still refused', async () => {
    const own = await registration('p3regown', owner);
    assert.equal((await confirmReg(owner, own.id, REASON)).status, 403);
  });
});
