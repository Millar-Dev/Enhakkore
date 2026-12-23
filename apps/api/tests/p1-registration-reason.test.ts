import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * Follow-up to P-3: the reason for confirming an event registration without
 * payment is stored on the registration itself (with who and when), not only
 * in the audit log, and is written in the same transaction as the
 * confirmation.
 *
 * - the reason, actor and time are on the record, and the staff list returns them;
 * - the audit entry still exists with the same reason;
 * - a paid confirmation leaves the fields null;
 * - no other endpoint can set or change them (extra body fields, generic PATCH);
 * - members never see them in any member-facing response.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const REASON = 'Complimentary ticket for the visiting school choir';
const FORGED = 'Forged reason sent by someone else';
const FIELDS = ['unpaidConfirmReason', 'unpaidConfirmedById', 'unpaidConfirmedAt'] as const;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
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
  return { id: created.body.id as string, name: `Staff ${prefix}`, token: await api.login(email, password) };
}

async function registration(prefix: string, extra: Record<string, unknown> = {}) {
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  const slug = `p3r-evt-${uniq()}`;
  const event = await prisma.event.create({ data: { slug, title: 'P3R event', description: 'x', startsAt: new Date(Date.now() + 700 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity: 20, verification: 'QR' } });
  const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 1000, currency: 'TZS', active: true, capacity: 20 } });
  const member = await api.register(prefix);
  const r = await api.request('POST', `/community/events/${slug}/register`, {
    token: member.token,
    body: { ticketId: ticket.id, quantity: 1, name: 'P3R Buyer', phone: `+2557150${String(Math.floor(Math.random() * 90000) + 10000)}`, ...extra },
  });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  const row = await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: r.body.reference } });
  return { row, member, slug, eventId: event.id, registerResponse: r.body };
}

const confirmReg = (token: string, id: string, body: Record<string, unknown> = {}) =>
  api.request('POST', `/cc/registrations/${id}/status`, { token, body: { status: 'CONFIRMED', ...body } });

function assertNoReason(where: string, body: unknown) {
  const text = JSON.stringify(body);
  assert.ok(!text.includes(REASON), `${where} leaks the reason`);
  for (const field of FIELDS) assert.ok(!text.includes(field), `${where} carries ${field}`);
}

describe('registration unpaid-confirmation reason', () => {
  test('stored on the record with the actor and the time; the audit entry keeps the same reason; staff list returns it', async () => {
    const { row } = await registration('p3r-store');
    const comp = await staffWith('p3r-comp', ['events.view', 'events.edit', 'bookings.confirm_unpaid']);
    const t0 = Date.now();
    const ok = await confirmReg(comp.token, row.id, { reason: REASON });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const t1 = Date.now();

    const stored = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(stored.status, 'CONFIRMED');
    assert.equal(stored.unpaidConfirmReason, REASON);
    assert.equal(stored.unpaidConfirmedById, comp.id);
    assert.ok(stored.unpaidConfirmedAt, 'time recorded');
    assert.ok(stored.unpaidConfirmedAt!.getTime() >= t0 - 1000 && stored.unpaidConfirmedAt!.getTime() <= t1 + 1000);
    assert.equal(ok.body.unpaidConfirmReason, REASON, 'the staff response returns it');

    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'registrations', entityId: row.id, actorId: comp.id }, orderBy: { createdAt: 'desc' } });
    const detail = JSON.parse(entry.after ?? '{}');
    assert.equal(detail.reason, REASON, 'audit keeps the same reason');
    assert.equal(detail.confirmedWithoutPayment, true);
    assert.equal(entry.sensitive, true);

    const list = await api.request('GET', `/cc/registrations?eventId=${row.eventId}`, { token: comp.token });
    assert.equal(list.status, 200);
    const item = list.body.items.find((it: any) => it.id === row.id);
    assert.equal(item.unpaidConfirmReason, REASON);
    assert.equal(item.unpaidConfirmedById, comp.id);
    assert.ok(item.unpaidConfirmedAt);
    assert.equal(item.unpaidConfirmedBy?.name, comp.name, 'the list names who confirmed it');
  });

  test('a paid confirmation (and a cancellation) leaves the fields null', async () => {
    const { row } = await registration('p3r-paid');
    const pay = await api.request('POST', `/cc/registrations/${row.id}/payments`, { token: owner, body: { amount: 1000, method: 'CASH', note: 'Paid in cash at the office desk.', confirmWhenPaid: false } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const events = await staffWith('p3r-ev', ['events.view', 'events.edit']);
    const ok = await confirmReg(events.token, row.id, { reason: 'Paid in cash at the office counter' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const stored = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(stored.status, 'CONFIRMED');
    for (const field of FIELDS) assert.equal(stored[field], null, `${field} stays null`);

    // Paid via the payment route's own auto-confirm.
    const auto = await registration('p3r-auto');
    const pay2 = await api.request('POST', `/cc/registrations/${auto.row.id}/payments`, { token: owner, body: { amount: 1000, method: 'CASH', note: 'Paid in cash at the office desk.', confirmWhenPaid: true } });
    assert.equal(pay2.status, 200, JSON.stringify(pay2.body));
    assert.equal(pay2.body.status, 'CONFIRMED');
    const stored2 = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: auto.row.id } });
    for (const field of FIELDS) assert.equal(stored2[field], null, `${field} stays null after paid auto-confirm`);

    const cancel = await registration('p3r-cancel');
    assert.equal((await api.request('POST', `/cc/registrations/${cancel.row.id}/status`, { token: events.token, body: { status: 'CANCELLED', reason: 'Asked us to cancel it' } })).status, 200);
    const stored3 = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: cancel.row.id } });
    for (const field of FIELDS) assert.equal(stored3[field], null, `${field} stays null after cancel`);
  });

  test('cannot be set or changed through any other endpoint (mass assignment)', async () => {
    const forged = { unpaidConfirmReason: FORGED, unpaidConfirmedById: 'someone-else', unpaidConfirmedAt: '2020-01-01T00:00:00.000Z' };

    // 1. The member's own registration request.
    const viaRegister = await registration('p3r-mass1', forged);
    for (const field of FIELDS) assert.equal(viaRegister.row[field], null, `register cannot set ${field}`);

    // 2. A payment, and a paid confirmation, carrying the fields.
    const pay = await api.request('POST', `/cc/registrations/${viaRegister.row.id}/payments`, { token: owner, body: { amount: 1000, method: 'CASH', note: 'Paid in cash at the office desk.', confirmWhenPaid: false, ...forged } });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    const events = await staffWith('p3r-mass', ['events.view', 'events.edit']);
    assert.equal((await confirmReg(events.token, viaRegister.row.id, forged)).status, 200);
    let stored = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: viaRegister.row.id } });
    for (const field of FIELDS) assert.equal(stored[field], null, `payment / paid confirm cannot set ${field}`);

    // 3. Door check-in carrying the fields.
    const checkIn = await api.request('POST', '/cc/registrations/check-in', { token: events.token, body: { reference: viaRegister.row.reference, count: 1, ...forged } });
    assert.equal(checkIn.status, 200, JSON.stringify(checkIn.body));
    stored = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: viaRegister.row.id } });
    for (const field of FIELDS) assert.equal(stored[field], null, `check-in cannot set ${field}`);

    // 4. Once stored, a later confirm / cancel / generic PATCH cannot change it.
    const { row, eventId } = await registration('p3r-mass2');
    const comp = await staffWith('p3r-mass-comp', ['events.view', 'events.edit', 'bookings.confirm_unpaid']);
    assert.equal((await confirmReg(comp.token, row.id, { reason: REASON })).status, 200);
    const first = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id } });

    const again = await confirmReg(owner, row.id, { reason: FORGED, ...forged });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    for (const path of [`/cc/r/registrations/${row.id}`, `/cc/r/eventRegistration/${row.id}`, `/cc/r/eventRegistrations/${row.id}`]) {
      const patch = await api.request('PATCH', path, { token: owner, body: { values: forged, ...forged } });
      assert.equal(patch.status, 404, `${path}: ${JSON.stringify(patch.body)}`);
    }
    // The event's own generic editor (its PATCH) does not reach the registrations under it.
    await api.request('PATCH', `/cc/r/events/${eventId}`, { token: owner, body: { values: { registrations: { updateMany: { where: {}, data: forged } }, ...forged } } });
    await api.request('POST', `/cc/registrations/${row.id}/payments`, { token: owner, body: { amount: 500, method: 'CASH', note: 'Paid in cash at the office desk.', ...forged } });
    await api.request('POST', '/cc/registrations/check-in', { token: owner, body: { reference: row.reference, count: 1, ...forged } });

    const after = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.unpaidConfirmReason, REASON);
    assert.equal(after.unpaidConfirmedById, comp.id);
    assert.equal(after.unpaidConfirmedAt?.toISOString(), first.unpaidConfirmedAt?.toISOString());

    // Cancelling keeps the record of the earlier unpaid confirmation (history), untouched.
    assert.equal((await api.request('POST', `/cc/registrations/${row.id}/status`, { token: owner, body: { status: 'CANCELLED', reason: 'Asked us to cancel it', ...forged } })).status, 200);
    const cancelled = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(cancelled.unpaidConfirmReason, REASON);
    assert.equal(cancelled.unpaidConfirmedById, comp.id);
  });

  test('members never see the reason in member-facing registration responses', async () => {
    const reg = await registration('p3r-member');
    assertNoReason('register response', reg.registerResponse);
    const comp = await staffWith('p3r-mem-comp', ['events.view', 'events.edit', 'bookings.confirm_unpaid']);
    assert.equal((await confirmReg(comp.token, reg.row.id, { reason: REASON })).status, 200);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: reg.row.id } })).unpaidConfirmReason, REASON);

    const token = reg.member.token;
    const event = await api.request('GET', `/public/events/${reg.slug}`, { token });
    assert.equal(event.status, 200);
    assert.equal(event.body.viewer?.registration?.status, 'CONFIRMED', 'the member does see their own registration');
    assertNoReason('event page viewer.registration', event.body);

    const mine = await api.request('GET', '/community/my-experiences', { token });
    assert.equal(mine.status, 200);
    assert.ok(JSON.stringify(mine.body).includes(reg.row.reference), 'their registration is listed');
    assertNoReason('my-experiences', mine.body);

    const passes = await api.request('GET', '/passes/mine', { token });
    assert.equal(passes.status, 200);
    assertNoReason('passes', passes.body);
    for (const pass of passes.body.items ?? []) {
      const one = await api.request('GET', `/passes/mine/${pass.reference}`, { token });
      assertNoReason('pass detail', one.body);
    }

    // The staff list itself is closed to members.
    const staffList = await api.request('GET', `/cc/registrations?eventId=${reg.eventId}`, { token });
    assert.ok([401, 403].includes(staffList.status));
    assertNoReason('refused staff list', staffList.body);
    // A staff member without events.view cannot read it either.
    const other = await staffWith('p3r-fin-only', ['finance.view']);
    assert.equal((await api.request('GET', `/cc/registrations?eventId=${reg.eventId}`, { token: other.token })).status, 403);
  });
});
