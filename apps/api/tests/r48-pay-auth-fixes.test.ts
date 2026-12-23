import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { after, before, describe, test } from 'node:test';
import { toMajor, toMinor } from '@enhakkore/shared';
import { ACCOUNTS, type Api, openDeparture, prisma, startApi, waitFor, invitationLinkFor } from './helpers';
import { testOutbox } from '../src/services/email';
import { changeAccountKeepingAnOwner, isTokenStale } from '../src/middleware/auth';
import { isTransactionConflict, retryOnConflict } from '../src/lib/txConflict';
import { ApiError } from '../src/lib/http';
import { EVENT_HOLD_MINUTES, guestHoldLimit, normalizePhone } from '../src/services/eventHolds';

/**
 * Tests for the fixes to the r48 retest findings: maker-checker on every
 * money route, the atomic last-owner rule, event hold expiry and phone
 * normalisation, session revocation on password reset, and race losers on
 * receipt decisions getting 409 instead of 500.
 */

let api: Api;
let owner: string;
let ownerId: string;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
});
after(async () => {
  await api.close();
});

async function arushaDeparture() {
  const page = await api.request('GET', '/public/trips/arusha-escape');
  const departure = page.body.departures.find((item: { bookable: boolean }) => item.bookable);
  assert.ok(departure, 'a bookable Arusha departure');
  await prisma.tripDate.update({ where: { id: departure.id }, data: { seatsBooked: 0, status: 'OPEN' } });
  return departure.id as string;
}

async function apply(token: string, departureId: string) {
  const applied = await api.request('POST', '/community/trips/apply', {
    token,
    body: { departureId, travellers: [{ fullName: 'Fix Applicant' }], contactPhone: '+255 700 333 555' },
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  return prisma.booking.findUniqueOrThrow({ where: { reference: applied.body.reference } });
}

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  return { id: created.body.id as string, email, token };
}

async function paidEvent(prefix: string, capacity = 60) {
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  const slug = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const event = await prisma.event.create({
    data: { slug, title: `Fix ${prefix}`, description: 'Paid', startsAt: new Date(Date.now() + 7 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity },
  });
  const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 20000, currency: 'TZS', active: true, capacity } });
  return { event, ticket, slug };
}

/* ============================ 1. maker-checker sweep ============================ */

describe('fix 1: nobody on the team acts on money that is their own', () => {
  test('refund, registration payment, registration confirm, own donation edit and legacy refund on one’s own records are refused (403)', async () => {
    const departureId = await arushaDeparture();
    const booking = await apply(owner, departureId);
    try {
      // Approve (towards a confirmed place) on one's own application.
      const approve = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action: 'approve' } });
      assert.equal(approve.status, 403);
      // Refund on one's own application.
      await prisma.booking.update({ where: { id: booking.id }, data: { amountPaid: 1000 } });
      const refund = await api.request('POST', `/cc/applications/${booking.id}/refund`, { token: owner, body: { amount: toMajor(1000, booking.currency), cancel: false } });
      assert.equal(refund.status, 403);
      assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).amountPaid, 1000);
      // Legacy admin refund on one's own booking.
      const legacy = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'mine' } });
      assert.equal(legacy.status, 403);
      // Withdrawing (cancelling) one's own application is still possible: it only gives seats back.
      const cancel = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action: 'cancel', reason: 'changed plans' } });
      assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    } finally {
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', amountPaid: 0 } });
    }

    // Event registration held by the owner.
    const { ticket, slug } = await paidEvent('own-reg');
    const reg = await api.request('POST', `/community/events/${slug}/register`, { token: owner, body: { ticketId: ticket.id, quantity: 1, name: 'Owner Person', phone: '+255 700 999 001' } });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    const registration = await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: reg.body.reference } });
    const pay = await api.request('POST', `/cc/registrations/${registration.id}/payments`, { token: owner, body: { amount: 20000, method: 'CASH', note: 'Paid in cash at the office desk.' } });
    assert.equal(pay.status, 403);
    const confirm = await api.request('POST', `/cc/registrations/${registration.id}/status`, { token: owner, body: { status: 'CONFIRMED' } });
    assert.equal(confirm.status, 403);
    const after = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: registration.id } });
    assert.equal(after.status, 'PENDING_PAYMENT');
    assert.equal(after.amountPaid, 0);
    assert.equal(await prisma.financeTransaction.count({ where: { registrationId: registration.id } }), 0);

    // A donation the owner made themselves cannot be marked verified by them.
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const donation = await prisma.donation.create({ data: { projectId: project.id, userId: ownerId, amount: 5000, currency: project.currency, status: 'PENDING', method: 'BANK_TRANSFER' } });
    const verify = await api.request('PATCH', `/cc/finance/donations/${donation.id}`, { token: owner, body: { status: 'SUCCEEDED' } });
    assert.equal(verify.status, 403);
    assert.equal((await prisma.donation.findUniqueOrThrow({ where: { id: donation.id } })).status, 'PENDING');
    await prisma.donation.delete({ where: { id: donation.id } });
  });

  test('a STAFF member with bookings.* and finance.* cannot refund or record money on their own application, but can on someone else’s', async () => {
    const departureId = await arushaDeparture();
    const s = await staffWith('fix-self-money', ['bookings.*', 'finance.*']);
    const mine = await apply(s.token, departureId);
    const other = await api.register('fix-other-applicant');
    const theirs = await apply(other.token, departureId);
    try {
      const own = await api.request('POST', `/cc/applications/${mine.id}/payments`, { token: s.token, body: { amount: toMajor(mine.totalAmount, mine.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
      assert.equal(own.status, 403);
      const fine = await api.request('POST', `/cc/applications/${theirs.id}/payments`, { token: s.token, body: { amount: toMajor(1000, theirs.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
      assert.equal(fine.status, 200, JSON.stringify(fine.body));
      const ownRefund = await api.request('POST', `/cc/applications/${mine.id}/refund`, { token: s.token, body: { amount: 1, cancel: false } });
      assert.equal(ownRefund.status, 403);
    } finally {
      await prisma.booking.updateMany({ where: { id: { in: [mine.id, theirs.id] } }, data: { status: 'CANCELLED' } });
    }
  });

  test('a recorded payment must be a positive whole number of minor units, no more than is due, in the booking’s currency', async () => {
    const departureId = await arushaDeparture();
    const t = await api.register('fix-amounts');
    const booking = await apply(t.token, departureId);
    const url = `/cc/applications/${booking.id}/payments`;
    try {
      const halfMinor = toMajor(1, booking.currency) / 2;
      const other = booking.currency === 'USD' ? 'TZS' : 'USD';
      const bad: Array<[unknown, string]> = [
        [0, 'zero'],
        [-100, 'negative'],
        [halfMinor, 'half a minor unit'],
        [toMajor(booking.totalAmount, booking.currency) + 1, 'more than the booking total'],
        [1e12, 'absurd'],
      ];
      for (const [amount, label] of bad) {
        const r = await api.request('POST', url, { token: owner, body: { amount, method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
        assert.ok(r.status === 422 || r.status === 400, `${label} → ${r.status}`);
      }
      const wrongCurrency = await api.request('POST', url, { token: owner, body: { amount: 1, currency: other, method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
      assert.equal(wrongCurrency.status, 422);
      assert.equal(wrongCurrency.body.error.code, 'currency_mismatch');
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      assert.equal(after.amountPaid, 0);
      assert.equal(await prisma.payment.count({ where: { bookingId: booking.id } }), 0);
      // The right currency, spelled in lower case, is accepted.
      const ok = await api.request('POST', url, { token: owner, body: { amount: toMajor(toMinor(1, booking.currency), booking.currency), currency: booking.currency.toLowerCase(), method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false } });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
    } finally {
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    }
  });
});

/* ============================ 2. last owner, atomically ============================ */

describe('fix 2: the last active owner can never be removed, whatever the path', () => {
  test('changeAccountKeepingAnOwner: two owners suspending each other concurrently leave one active (10 rounds), and the sole owner cannot be suspended', async () => {
    const realOthers = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: true } });
    const stamp = Date.now();
    const hash = await bcrypt.hash('x-unused-123', 4);
    const a = await prisma.user.create({ data: { email: `fix-own-a-${stamp}@test.local`, name: 'Owner A', role: 'ADMIN', passwordHash: hash } });
    const b = await prisma.user.create({ data: { email: `fix-own-b-${stamp}@test.local`, name: 'Owner B', role: 'ADMIN', passwordHash: hash } });
    const suspend = (id: string) => changeAccountKeepingAnOwner(id, 'protect', (tx) => tx.user.update({ where: { id }, data: { status: 'SUSPENDED' } }));
    try {
      for (let round = 0; round < 10; round += 1) {
        await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { status: 'ACTIVE' } });
        const results = await Promise.allSettled([suspend(a.id), suspend(b.id)]);
        const active = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', isDemo: false } });
        assert.equal(active, 1, `round ${round}: ${results.map((r) => r.status).join(',')}`);
        const refused = results.filter((r) => r.status === 'rejected');
        assert.equal(refused.length, 1);
        const reason = (refused[0] as PromiseRejectedResult).reason;
        assert.ok(reason instanceof ApiError && reason.code === 'last_admin', String(reason));
      }
      // Sole active owner: refused outright.
      await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { status: 'ACTIVE' } });
      await prisma.user.update({ where: { id: b.id }, data: { status: 'SUSPENDED' } });
      await assert.rejects(suspend(a.id), (error: unknown) => error instanceof ApiError && error.code === 'last_admin');
      // 'refuse' mode never touches an owner, even if the route's earlier read said otherwise.
      await assert.rejects(
        changeAccountKeepingAnOwner(b.id, 'refuse', (tx) => tx.user.update({ where: { id: b.id }, data: { role: 'TRAVELER' } })),
        (error: unknown) => error instanceof ApiError && error.status === 403,
      );
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: b.id } })).role, 'ADMIN');
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: [a.id, b.id] } } }).catch(async () => {
        await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { role: 'TRAVELER', status: 'SUSPENDED', isDemo: true } });
      });
      await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: false } });
    }
  });

  test('every HTTP path that suspends, demotes or removes access refuses the owner, and the legacy route refuses the last owner', async () => {
    const s = await staffWith('fix-owner-paths', ['*']);
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Finance Manager' } });
    const attempts: Array<[string, string, unknown, string]> = [
      ['POST', `/cc/people/members/${ownerId}/status`, { status: 'SUSPENDED', reason: 'test suspend' }, 'cc member status'],
      ['PATCH', `/cc/people/staff/${ownerId}`, { roleIds: [] }, 'cc staff removal'],
      ['PATCH', `/cc/people/staff/${ownerId}`, { roleIds: [role.id] }, 'cc staff re-role'],
      ['POST', '/cc/people/staff', { email: ACCOUNTS.admin, roleId: role.id }, 'cc add staff (owner email)'],
    ];
    for (const token of [owner, s.token]) {
      for (const [method, path, body, label] of attempts) {
        const r = await api.request(method, path, { token, body });
        assert.ok(r.status >= 400 && r.status < 500, `${label} → ${r.status}`);
      }
    }
    const row = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    assert.equal(row.role, 'ADMIN');
    assert.equal(row.status, 'ACTIVE');

    // Legacy route: with only one real active owner left, suspending them is refused with last_admin.
    const realOthers = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: true } });
    const stamp = Date.now();
    const hash = await bcrypt.hash('Second-Owner-123', 4);
    const actor = await prisma.user.create({ data: { email: `fix-own-c-${stamp}@test.local`, name: 'Owner C', role: 'ADMIN', passwordHash: hash } });
    const last = await prisma.user.create({ data: { email: `fix-own-d-${stamp}@test.local`, name: 'Owner D', role: 'ADMIN', passwordHash: hash } });
    try {
      const tc = (await api.request('POST', '/auth/login', { body: { email: actor.email, password: 'Second-Owner-123' } })).body.token;
      assert.ok(tc);
      await prisma.user.update({ where: { id: actor.id }, data: { isDemo: true } }); // C no longer counts as a real owner; D is the last one
      const r = await api.request('POST', `/admin/users/${last.id}/status`, { token: tc, body: { status: 'SUSPENDED' } });
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.equal(r.body.error.code, 'last_admin');
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: last.id } })).status, 'ACTIVE');
    } finally {
      await prisma.session.deleteMany({ where: { userId: { in: [actor.id, last.id] } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: [actor.id, last.id] } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: [actor.id, last.id] } } }).catch(() => undefined);
      await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: false } });
    }
  });
});

/* ============================ 6. event holds ============================ */

describe('fix 6: unpaid event holds', () => {
  test('phone numbers are compared in one canonical form', () => {
    for (const raw of ['+255712000999', '+255 712 000 999', '255712000999', '+255-712-000-999', '00255712000999', '0712 000 999', '(0712) 000-999']) {
      assert.equal(normalizePhone(raw), '+255712000999', raw);
    }
    assert.notEqual(normalizePhone('+254712000999'), normalizePhone('+255712000999'));
    assert.equal(guestHoldLimit(null), 20);
    assert.equal(guestHoldLimit(60), 20);
    assert.equal(guestHoldLimit(3), 2);
    assert.equal(guestHoldLimit(1), 1);
  });

  // Round 2 (M-13): paid tickets need an account, so these run signed in. Each
  // attempt uses a DIFFERENT account, so only the phone/email matching stops it.
  test('the same email in another case, or a national-format number, cannot open a second hold; a guest cannot hold a paid ticket at all', async () => {
    const { ticket, slug } = await paidEvent('hold-email', 30);
    const [a, b, c] = await Promise.all([api.register('hold-email-a'), api.register('hold-email-b'), api.register('hold-email-c')]);
    const first = await api.request('POST', `/community/events/${slug}/register`, { token: a.token, body: { ticketId: ticket.id, quantity: 2, name: 'Guest One', phone: '+255 713 111 222', email: 'Guest.One@Example.com' } });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const sameEmail = await api.request('POST', `/community/events/${slug}/register`, { token: b.token, body: { ticketId: ticket.id, quantity: 2, name: 'Guest One', phone: '+255 799 999 999', email: 'guest.one@example.com' } });
    assert.equal(sameEmail.status, 409);
    assert.equal(sameEmail.body.error.code, 'pending_hold');
    const national = await api.request('POST', `/community/events/${slug}/register`, { token: c.token, body: { ticketId: ticket.id, quantity: 2, name: 'Guest One', phone: '0713 111 222' } });
    assert.equal(national.status, 409);
    const stored = await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: first.body.reference } });
    assert.equal(stored.phone, '+255713111222');
    assert.equal(stored.email, 'guest.one@example.com');
    const guest = await api.request('POST', `/community/events/${slug}/register`, { body: { ticketId: ticket.id, quantity: 1, name: 'Greedy Guest', phone: '+255 744 000 111' } });
    assert.equal(guest.status, 401);
    assert.equal(guest.body.error.code, 'sign_in_required');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 2);
  });

  test(`an unpaid hold expires after ${EVENT_HOLD_MINUTES} minutes: its tickets return, and the person may hold again`, async () => {
    const { ticket, slug, event } = await paidEvent('hold-expiry', 20);
    const [slow, part, someone] = await Promise.all([api.register('hold-slow'), api.register('hold-part'), api.register('hold-someone')]);
    const phone = '+255 715 000 321';
    const first = await api.request('POST', `/community/events/${slug}/register`, { token: slow.token, body: { ticketId: ticket.id, quantity: 10, name: 'Slow Payer', phone } });
    assert.equal(first.status, 201);
    const again = await api.request('POST', `/community/events/${slug}/register`, { token: slow.token, body: { ticketId: ticket.id, quantity: 1, name: 'Slow Payer', phone } });
    assert.equal(again.status, 409, 'a live hold still blocks a second one');

    // A partly paid hold never expires; an unpaid one does.
    const other = await api.request('POST', `/community/events/${slug}/register`, { token: part.token, body: { ticketId: ticket.id, quantity: 2, name: 'Part Payer', phone: '+255 716 000 654' } });
    assert.equal(other.status, 201);
    const old = new Date(Date.now() - (EVENT_HOLD_MINUTES + 1) * 60_000);
    await prisma.eventRegistration.update({ where: { reference: first.body.reference }, data: { createdAt: old } });
    await prisma.eventRegistration.update({ where: { reference: other.body.reference }, data: { createdAt: old, amountPaid: 1000 } });

    // Reading the event releases the expired hold lazily: "remaining" counts the 10 tickets again.
    const page = await api.request('GET', `/public/events/${slug}`);
    assert.equal(page.status, 200);
    const shown = page.body.tickets.find((item: { id: string }) => item.id === ticket.id);
    assert.equal(shown.remaining, 18);
    const expired = await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: first.body.reference } });
    assert.equal(expired.status, 'CANCELLED');
    assert.match(expired.notes ?? '', /Hold expired/);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: other.body.reference } })).status, 'PENDING_PAYMENT');

    // The same person can now hold again, and releasing twice never returns tickets twice.
    const renewed = await api.request('POST', `/community/events/${slug}/register`, { token: slow.token, body: { ticketId: ticket.id, quantity: 10, name: 'Slow Payer', phone: '255715000321' } });
    assert.equal(renewed.status, 201, JSON.stringify(renewed.body));
    await api.request('GET', `/public/events/${slug}`);
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 12);

    // An expired hold also releases on registration itself (no read in between).
    await prisma.eventRegistration.update({ where: { reference: renewed.body.reference }, data: { createdAt: old } });
    const third = await api.request('POST', `/community/events/${slug}/register`, { token: someone.token, body: { ticketId: ticket.id, quantity: 8, name: 'Someone Else', phone: '+255 717 000 987' } });
    assert.equal(third.status, 201, JSON.stringify(third.body));
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 10);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { reference: renewed.body.reference } })).status, 'CANCELLED');
    void event;
  });
});

/* ============================ 7. sessions end on reset ============================ */

describe('fix 7: a password reset ends every existing session', () => {
  test('isTokenStale judges new tokens to the millisecond, old ones to the second', () => {
    const changed = new Date(Math.floor(Date.now() / 1000) * 1000 + 500); // half-way through a second
    const sec = Math.floor(changed.getTime() / 1000);
    assert.equal(isTokenStale(sec, changed, changed.getTime() - 1), true, 'minted 1 ms before the change, same second');
    assert.equal(isTokenStale(sec, changed, changed.getTime() + 1), false, 'minted after the change');
    assert.equal(isTokenStale(sec - 1, changed, changed.getTime() - 1000), true);
    // Tokens from before this change carry only whole-second iat: same second survives here, the session revocation covers it.
    assert.equal(isTokenStale(sec, changed), false);
    assert.equal(isTokenStale(sec - 1, changed), true);
    assert.equal(isTokenStale(undefined, changed), true);
    assert.equal(isTokenStale(sec, null), false);
  });

  test('link and code routes revoke all prior Session rows; a token minted in the same second as the reset is dead', async () => {
    for (const route of ['link', 'code'] as const) {
      const m = await api.register(`fix-reset-${route}`);
      const second = (await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } })).body.token as string;
      testOutbox.length = 0;
      assert.equal((await api.request('POST', '/auth/forgot-password', { body: { email: m.email } })).status, 200);
      const mail = await waitFor(() => testOutbox.find((item) => item.to === m.email));
      const link = decodeURIComponent(mail.text.match(/reset-password\?token=([^\s]+)/)![1]!);
      const code = mail.text.match(/Your code: (\d{6})/)![1]!;
      // A session minted immediately before the reset (very likely the same second).
      const sameSecond = (await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } })).body.token as string;
      const reset =
        route === 'link'
          ? await api.request('POST', '/auth/reset-password', { body: { token: link, password: 'Fresh-Pass-123' } })
          : await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Fresh-Pass-123' } });
      assert.equal(reset.status, 200, JSON.stringify(reset.body));
      for (const [label, token] of [['register', m.token], ['login', second], ['same second', sameSecond]] as const) {
        assert.equal((await api.request('GET', '/auth/session', { token })).status, 401, `${route}: ${label} token survived the reset`);
      }
      const sid = (jwt.decode(reset.body.token) as { sid: string }).sid;
      const live = await prisma.session.findMany({ where: { userId: m.id, revokedAt: null }, select: { id: true } });
      assert.deepEqual(live.map((row) => row.id), [sid], 'only the session the reset handed back is live');
      assert.equal((await api.request('GET', '/auth/session', { token: reset.body.token })).status, 200);
    }
  });
});

/* ============================ 8. race losers get 409 ============================ */

describe('fix 8: database-level conflicts become clean answers', () => {
  test('isTransactionConflict and retryOnConflict', async () => {
    assert.equal(isTransactionConflict({ code: 'P2034', message: 'Transaction failed due to a write conflict or a deadlock' }), true);
    assert.equal(isTransactionConflict({ code: 'P1008', message: 'Socket timeout' }), true);
    assert.equal(isTransactionConflict(new Error('SqliteFailure: SQLITE_BUSY: database is locked')), true);
    assert.equal(isTransactionConflict({ code: 'P2010', meta: { code: '40001', message: 'could not serialize access' } }), true);
    assert.equal(isTransactionConflict({ code: 'P2002' }), false);
    assert.equal(isTransactionConflict(new ApiError(409, 'x', 'already_decided')), false);
    assert.equal(isTransactionConflict(new Error('boom')), false);
    let calls = 0;
    const value = await retryOnConflict(async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('Transaction failed due to a write conflict'), { code: 'P2034' });
      return 'done';
    });
    assert.equal(value, 'done');
    assert.equal(calls, 3);
    let other = 0;
    await assert.rejects(retryOnConflict(async () => {
      other += 1;
      throw new ApiError(409, 'decided', 'already_decided');
    }));
    assert.equal(other, 1, 'a clean refusal is never retried');
  });

  test('racing receipt decisions: one winner, every loser 409 (never 500), over several rounds', async () => {
    const departureId = await arushaDeparture();
    for (let round = 0; round < 3; round += 1) {
      const t = await api.register(`fix-race-${round}`);
      const booking = await apply(t.token, departureId);
      const receipt = await api.request('POST', `/community/applications/${booking.reference}/receipts`, {
        token: t.token,
        body: { amount: 5000, methodName: 'M-Pesa', transactionRef: `TXF${round}${Date.now().toString(36)}`, payerPhone: '0712345678', acceptedTerms: true },
      });
      assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
      const receiptId = (await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: receipt.body.reference } })).id;
      const bodies = [{ action: 'approve', amount: 5000 }, { action: 'reject', note: 'no' }, { action: 'approve', amount: 5000 }, { action: 'verify' }, { action: 'reject', note: 'no' }, { action: 'approve', amount: 5000 }];
      const results = await Promise.all(bodies.map((body) => api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body })));
      const summary = results.map((r) => `${r.status}:${r.body?.error?.code ?? ''}`).join(',');
      assert.equal(results.filter((r) => r.status >= 500).length, 0, summary);
      const decisive = results.filter((r, i) => r.status === 200 && bodies[i]!.action !== 'verify');
      assert.ok(decisive.length <= 1, summary);
      for (const r of results) if (r.status !== 200) assert.ok(r.status === 409 || r.status === 422, summary);
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      assert.ok(after.amountPaid === 0 || after.amountPaid === 5000, summary);
      assert.ok((await prisma.payment.count({ where: { bookingId: booking.id } })) <= 1, summary);
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    }
  });
});

/* ============================ 3/4 extras ============================ */

describe('fixes 3 and 4: impact contributions', () => {
  test('a FUNDED project refuses both a standalone gift and a checkout add-on', async () => {
    const base = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = base;
    const funded = await prisma.impactProject.create({ data: { ...rest, slug: `fix-funded-${Date.now()}`, title: 'Fix funded', status: 'FUNDED', raised: 0, contributorCount: 0 } });
    const t = await api.register('fix-funded');
    const gift = await api.request('POST', `/impact/projects/${funded.slug}/donate`, { token: t.token, body: { amount: 1000, paymentMethod: 'MOBILE_MONEY' } });
    assert.equal(gift.status, 422);
    const departure = await openDeparture('zanzibar-escape', 2);
    const book = await api.request('POST', '/bookings', {
      token: t.token,
      body: { tripDateId: departure.id, travellers: 1, travellerDetails: [{ fullName: 'Fix Traveller' }], paymentMethod: 'MOBILE_MONEY', impactAmount: 1000, impactProjectId: funded.id },
    });
    assert.ok(book.status === 400 || book.status === 422, `checkout add-on to a FUNDED project → ${book.status}`);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: funded.id } })).raised, 0);
  });
});
