import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { after, before, beforeEach, describe, test } from 'node:test';
import { toMajor } from '@enhakkore/shared';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi, waitFor, refundForm } from './helpers';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { MAX_MANUAL_PAYMENT } from '../src/services/payments/policy';

/**
 * Fixes for the round-2 retest (r49): step-up vs password change, staff
 * invitations emailed, atomic refunds and manual payments, receipt bounds,
 * paid tickets need an account, registration status transitions, locked
 * verified ledger lines, maker-checker on hand-recorded money, application
 * withdraw/complete races and NODE_ENV normalisation.
 */

let api: Api;
let owner: string;
let ownerReauth: string;
const API_DIR = path.resolve(__dirname, '..');
const TSX = path.resolve(API_DIR, '../../node_modules/.bin/tsx');
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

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
beforeEach(() => {
  testOutbox.length = 0;
});

const asOwner = (method: string, p: string, body?: unknown) => api.request(method, p, { token: owner, body, headers: { 'X-Reauth': ownerReauth } });

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await asOwner('POST', '/cc/people/staff', { email, name: `Staff ${prefix}`, roleId: role.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  return { id: created.body.id as string, email, token, password };
}

async function departure(seats = 6) {
  const row = await prisma.tripDate.findFirst({
    where: { trip: { slug: 'arusha-escape', status: 'PUBLISHED' }, startDate: { gt: new Date(Date.now() + 86_400_000) }, status: { notIn: ['CLOSED', 'DEPARTED'] } },
    orderBy: { startDate: 'asc' },
  });
  assert.ok(row);
  await prisma.tripDate.update({ where: { id: row.id }, data: { seatsBooked: Math.max(0, row.capacity - seats), status: 'OPEN', bookingDeadline: null } });
  return row;
}

async function apply(token: string, departureId: string) {
  const r = await api.request('POST', '/community/trips/apply', { token, body: { departureId, travellers: [{ fullName: 'R49 Applicant' }], contactPhone: '+255 700 111 333' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } });
}

async function event(price: number, capacity: number) {
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  const slug = `r49-evt-${uniq()}`;
  const ev = await prisma.event.create({
    data: { slug, title: 'R49 event', description: 'x', startsAt: new Date(Date.now() + 7 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity },
  });
  const ticket = await prisma.eventTicket.create({ data: { eventId: ev.id, name: 'T', price, currency: 'TZS', active: true, capacity } });
  return { event: ev, ticket, slug };
}
const register = (slug: string, ticketId: string, quantity: number, phone: string, token?: string) =>
  api.request('POST', `/community/events/${slug}/register`, { token, body: { ticketId, quantity, name: 'R49 Guest', phone } });

async function forgetTotpStep(userId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${userId}` } });
}

/** A demo-flagged second owner (so owner-count rules are unaffected), with two-factor on. */
async function twoFactorOwner(tag: string) {
  const email = `r49-${tag}-${uniq()}@test.local`;
  const user = await prisma.user.create({ data: { email, name: 'R49 Owner', role: 'ADMIN', isDemo: true, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
  const first = await api.request('POST', '/auth/login', { body: { email, password: 'OwnerPass-123' } });
  const setup = await api.request('POST', '/auth/2fa/setup', { token: first.body.token });
  const secret: string = setup.body.secret;
  assert.equal((await api.request('POST', '/auth/2fa/enable', { token: first.body.token, body: { code: totpCode(secret) } })).status, 200);
  await forgetTotpStep(user.id);
  return { user, email, secret, retire: () => prisma.user.update({ where: { id: user.id }, data: { role: 'TRAVELER', status: 'SUSPENDED' } }) };
}
const sensitive = (token: string, headers?: Record<string, string>) =>
  api.request('POST', '/cc/people/roles', { token, headers, body: { name: `r49-role-${uniq()}`, permissions: ['members.view'] } });

/* ============================ 1. step-up and password change ============================ */

describe('r49 fix 1: step-up cannot be skipped', () => {
  test('a fresh full sign-in counts as recent; its token carries authAt', async () => {
    const o = await twoFactorOwner('fresh');
    try {
      const login = await api.request('POST', '/auth/login', { body: { email: o.email, password: 'OwnerPass-123', code: totpCode(o.secret) } });
      assert.equal(login.status, 200);
      assert.equal(typeof (jwt.decode(login.body.token) as { authAt?: number }).authAt, 'number');
      assert.equal((await sensitive(login.body.token)).status, 201);
    } finally {
      await o.retire();
    }
  });

  test('2FA password change needs the authenticator code (403, not 401), and its new session still has to step up', async () => {
    const o = await twoFactorOwner('pw');
    try {
      const login = await api.request('POST', '/auth/login', { body: { email: o.email, password: 'OwnerPass-123', code: totpCode(o.secret) } });
      await forgetTotpStep(o.user.id);
      const none = await api.request('POST', '/auth/password', { token: login.body.token, body: { currentPassword: 'OwnerPass-123', newPassword: 'OwnerPass-456' } });
      assert.equal(none.status, 403);
      assert.equal(none.body.error.code, 'two_factor_required');
      const wrong = await api.request('POST', '/auth/password', { token: login.body.token, body: { currentPassword: 'OwnerPass-123', newPassword: 'OwnerPass-456', code: totpCode(o.secret) === '000000' ? '111111' : '000000' } });
      assert.equal(wrong.status, 403);
      assert.equal(wrong.body.error.code, 'two_factor_invalid');
      assert.ok(await bcrypt.compare('OwnerPass-123', (await prisma.user.findUniqueOrThrow({ where: { id: o.user.id } })).passwordHash), 'unchanged');

      const ok = await api.request('POST', '/auth/password', { token: login.body.token, body: { currentPassword: 'OwnerPass-123', newPassword: 'OwnerPass-456', code: totpCode(o.secret) } });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal((jwt.decode(ok.body.token) as { authAt?: number }).authAt, undefined, 'a password-change session is not a full sign-in');
      const blocked = await sensitive(ok.body.token);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.body.error.code, 'reauth_required');
      // Proper step-up (password + a fresh code) still works on that session.
      await forgetTotpStep(o.user.id);
      const step = await api.request('POST', '/auth/reauth', { token: ok.body.token, body: { password: 'OwnerPass-456', code: totpCode(o.secret) } });
      assert.equal(step.status, 200);
      assert.equal((await sensitive(ok.body.token, { 'X-Reauth': step.body.reauthToken })).status, 201);
    } finally {
      await o.retire();
    }
  });

  test('a member without two-factor still changes the password with just the current one', async () => {
    const m = await api.register('r49-pw-member');
    const r = await api.request('POST', '/auth/password', { token: m.token, body: { currentPassword: 'TestPass-123', newPassword: 'TestPass-456' } });
    assert.equal(r.status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: r.body.token })).status, 200);
  });

  test('a session from a password reset is not a recent full sign-in', async () => {
    const email = `r49-reset-owner-${uniq()}@test.local`;
    const user = await prisma.user.create({ data: { email, name: 'R49 Reset Owner', role: 'ADMIN', isDemo: true, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
    try {
      await api.request('POST', '/auth/forgot-password', { body: { email } });
      const mail = await waitFor(() => testOutbox.find((m) => m.to === email));
      const code = mail.text.match(/Your code: (\d{6})/)![1]!;
      const reset = await api.request('POST', '/auth/reset-password/code', { body: { email, code, password: 'OwnerPass-789' } });
      assert.equal(reset.status, 200, JSON.stringify(reset.body));
      const r = await sensitive(reset.body.token);
      assert.equal(r.status, 403);
      assert.equal(r.body.error.code, 'reauth_required');
    } finally {
      await prisma.user.update({ where: { id: user.id }, data: { role: 'TRAVELER', status: 'SUSPENDED' } });
    }
  });

  test('a renewed member session carries no authAt', async () => {
    const m = await api.register('r49-renew');
    const r = await api.request('POST', '/auth/session/renew', { token: m.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((jwt.decode(r.body.token) as { authAt?: number }).authAt, undefined);
    assert.equal(typeof (jwt.decode(m.token) as { authAt?: number }).authAt, 'number', 'sign-up is a full sign-in');
  });

  test('a token whose session row was re-dated no longer counts as recent', async () => {
    const owner2 = await twoFactorOwner('redate');
    try {
      const login = await api.request('POST', '/auth/login', { body: { email: owner2.email, password: 'OwnerPass-123', code: totpCode(owner2.secret) } });
      const sid = (jwt.decode(login.body.token) as { sid: string }).sid;
      await prisma.session.update({ where: { id: sid }, data: { createdAt: new Date(Date.now() - 1000) } });
      assert.equal((await sensitive(login.body.token)).status, 403);
    } finally {
      await owner2.retire();
    }
  });

  test('a staff invitation is emailed, never returned; the reply names a masked address', async () => {
    const role = await prisma.adminRole.create({ data: { name: `r49-inv-${uniq()}`, permissions: JSON.stringify(['members.view']) } });
    const email = `r49-invitee-${uniq()}@test.local`;
    const r = await asOwner('POST', '/cc/people/staff', { email, name: 'R49 Invitee', roleId: role.id });
    assert.equal(r.status, 201);
    assert.ok(!JSON.stringify(r.body).includes('token='), JSON.stringify(r.body));
    assert.equal(r.body.invitationLink, undefined);
    assert.equal(r.body.invited, true);
    assert.equal(r.body.emailed, false, 'no email service in tests');
    assert.match(r.body.sentTo, /^r4•+@test\.local$/);
    assert.match(invitationLinkFor(email), /reset-password\?token=/);
  });
});

/* ============================ 2-4. refunds, manual payments, receipts ============================ */

describe('r49 fixes 2-4: money is never counted past the balance', () => {
  test('refunds: sub-unit amounts and more than was paid are refused; a second full refund fails', async () => {
    const dep = await departure();
    const m = await api.register('r49-refund');
    const booking = await apply(m.token, dep.id);
    const total = toMajor(booking.totalAmount, booking.currency);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: total, method: 'CASH', note: 'Paid by the traveller at the office desk.' })).status, 200);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/refund`, await refundForm(booking.id, { amount: 0.5 }))).status, 422);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/refund`, await refundForm(booking.id, { amount: total + 1 }))).status, 422);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/refund`, await refundForm(booking.id, { amount: total }))).status, 200);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/refund`, await refundForm(booking.id, { amount: total }))).status, 422);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).amountPaid, 0);
  });

  test('manual payments are capped at the outstanding balance, and parallel payments never overpay', async () => {
    const dep = await departure();
    const m = await api.register('r49-manual');
    const booking = await apply(m.token, dep.id);
    const total = toMajor(booking.totalAmount, booking.currency);
    const part = Math.floor(total / 4);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: part, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false })).status, 200);
    const over = await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: total - part + 1, method: 'CASH', note: 'Paid by the traveller at the office desk.' });
    assert.equal(over.status, 422);
    const rest = total - part;
    const race = await Promise.all([0, 1, 2].map(() => asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: rest, method: 'CASH', note: 'Paid by the traveller at the office desk.', confirmWhenPaid: false })));
    assert.equal(race.filter((r) => r.status === 200).length, 1, race.map((r) => r.status).join(','));
    assert.ok(race.every((r) => [200, 409, 422, 503].includes(r.status)), race.map((r) => r.status).join(','));
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(after.amountPaid, after.totalAmount);
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id, provider: 'manual' } }), 2);
    const paidAgain = await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: 1, method: 'CASH', note: 'Paid by the traveller at the office desk.' });
    assert.equal(paidAgain.status, 422);
    assert.equal(paidAgain.body.error.code, 'already_paid');
  });

  test('registration payments are capped at the outstanding balance', async () => {
    const { ticket, slug } = await event(20000, 10);
    const m = await api.register('r49-regpay');
    const r = await register(slug, ticket.id, 1, '+255700490001', m.token);
    assert.equal(r.status, 201);
    const reg = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: r.body.reference } });
    assert.equal((await asOwner('POST', `/cc/registrations/${reg.id}/payments`, { amount: 5000, method: 'CASH', note: 'Paid in cash at the office desk.' })).status, 200);
    assert.equal((await asOwner('POST', `/cc/registrations/${reg.id}/payments`, { amount: 15001, method: 'CASH', note: 'Paid in cash at the office desk.' })).status, 422);
    assert.equal((await asOwner('POST', `/cc/registrations/${reg.id}/payments`, { amount: 15000, method: 'CASH', note: 'Paid in cash at the office desk.' })).status, 200);
    const after = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: reg.id } });
    assert.equal(after.amountPaid, 20000);
    assert.equal(after.status, 'CONFIRMED');
    assert.equal((await asOwner('POST', `/cc/registrations/${reg.id}/payments`, { amount: 1, method: 'CASH', note: 'Paid in cash at the office desk.' })).status, 422);
  });

  test('receipt approval: over MAX_MANUAL_PAYMENT or the balance is a 422 before anything is written', async () => {
    const dep = await departure();
    const m = await api.register('r49-receipt');
    const booking = await apply(m.token, dep.id);
    const submit = () =>
      api.request('POST', `/community/applications/${booking.reference}/receipts`, { token: m.token, body: { amount: 5000, methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true } });
    const rc = await submit();
    assert.equal(rc.status, 201);
    const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc.body.reference } });
    for (const amount of [MAX_MANUAL_PAYMENT + 1, booking.totalAmount + 1, 1e12]) {
      const r = await asOwner('POST', `/cc/receipts/${receipt.id}/decision`, { action: 'approve', amount });
      assert.equal(r.status, 422, `${amount} → ${r.status}`);
    }
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'SUBMITTED', 'still open after refusals');
    assert.equal((await asOwner('POST', `/cc/receipts/${receipt.id}/decision`, { action: 'approve', amount: booking.totalAmount })).status, 200);
    const paid = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(paid.amountPaid, paid.totalAmount);
    // A second receipt on a fully paid booking cannot add money.
    const rc2 = await submit();
    if (rc2.status === 201) {
      const second = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc2.body.reference } });
      const r = await asOwner('POST', `/cc/receipts/${second.id}/decision`, { action: 'approve' });
      assert.equal(r.status, 422);
      assert.equal(r.body.error.code, 'already_paid');
    }
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).amountPaid, paid.totalAmount);
  });
});

/* ============================ 5-6. event tickets ============================ */

describe('r49 fixes 5-6: paid tickets need an account; registration status moves are valid', () => {
  test('a guest is asked to sign in for a paid ticket; free tickets stay open to guests', async () => {
    const paid = await event(20000, 10);
    const r = await register(paid.slug, paid.ticket.id, 1, '+255700490101');
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'sign_in_required');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: paid.ticket.id } })).sold, 0);
    const free = await event(0, 10);
    const f = await register(free.slug, free.ticket.id, 2, '+255700490102');
    assert.equal(f.status, 201);
    assert.equal(f.body.status, 'CONFIRMED');
  });

  test('confirming a pending registration takes nothing twice; a cancelled one is only opened again by its own action, which re-takes its tickets if they are free', async () => {
    const { ticket, slug } = await event(20000, 3);
    const a = await api.register('r49-conf-a');
    const ra = await register(slug, ticket.id, 2, '+255700490201', a.token);
    const regA = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: ra.body.reference } });
    assert.equal((await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CONFIRMED', reason: 'P-3: owner confirms without payment (test)' })).status, 200);
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 2);
    // Cancel, then open again while the tickets are still free: re-taken. Setting the status is refused (repair 2, part B).
    const reopen = async () => {
      const now = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: regA.id } });
      return asOwner('POST', `/cc/registrations/${regA.id}/reopen`, { reason: 'They want to come after all', agreedHow: 'PHONE', agreedOn: '2026-01-05', agreementNote: 'Said on the phone they will pay', uses: 0, version: now.updatedAt.toISOString() });
    };
    assert.equal((await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CANCELLED' })).status, 200);
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 0);
    const byStatus = await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CONFIRMED', reason: 'P-3: owner confirms without payment (test)' });
    assert.equal(byStatus.body.error?.code, 'reopen_required');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 0);
    const reopened = await reopen();
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
    assert.equal(reopened.body.status, 'PENDING_PAYMENT', 'unpaid, so it waits for payment again');
    assert.equal((await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CONFIRMED', reason: 'P-3: owner confirms without payment (test)' })).status, 200);
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 2);
    // Cancel again, someone takes 2 of 3: opening A (2) again would oversell → 409.
    await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CANCELLED' });
    const b = await api.register('r49-conf-b');
    assert.equal((await register(slug, ticket.id, 2, '+255700490202', b.token)).status, 201);
    const refused = await reopen();
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: regA.id } })).status, 'CANCELLED');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, 2);
    // Refunded registrations are not revived; payments on a cancelled one are refused unless confirmed as really received.
    await prisma.eventRegistration.update({ where: { id: regA.id }, data: { status: 'REFUNDED' } });
    assert.equal((await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CONFIRMED', reason: 'P-3: owner confirms without payment (test)' })).status, 422);
    assert.equal((await asOwner('POST', `/cc/registrations/${regA.id}/payments`, { amount: 1000, method: 'CASH', note: 'Paid in cash at the office desk.' })).status, 422);
  });
});

/* ============================ 7-8. ledger lines and donations ============================ */

describe('r49 fixes 7-8: verified lines are locked; one person never records and verifies money', () => {
  test('hand-recorded lines start pending; the recorder cannot verify; another person can; then the figures are locked', async () => {
    const maker = await staffWith('r49-maker', ['finance.*']);
    const checker = await staffWith('r49-checker', ['finance.*']);
    const t = await api.request('POST', '/cc/finance/transactions', {
      token: maker.token,
      body: { type: 'EXPENSE', date: '2026-12-02', amount: 40, currency: 'USD', division: 'TRAVEL', category: 'TRANSPORT', status: 'VERIFIED' },
    });
    assert.equal(t.status, 201);
    assert.equal(t.body.status, 'PENDING', 'asking for VERIFIED on creation is self-verification');
    assert.equal(t.body.verifiedById, null);
    const id = t.body.id;
    // Someone else cannot change the maker's figures (they would then verify their own numbers)...
    const edit = await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: checker.token, body: { amount: 45 } });
    assert.equal(edit.status, 403);
    assert.equal(edit.body.error.code, 'maker_checker');
    // ...but may add a note, and may send the same figures unchanged.
    assert.equal((await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: checker.token, body: { notes: 'Checked the statement', amount: 40, currency: 'USD' } })).status, 200);
    // The maker corrects their own pending line, but cannot verify it.
    assert.equal((await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: maker.token, body: { amount: 41 } })).status, 200);
    const self = await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: maker.token, body: { status: 'VERIFIED' } });
    assert.equal(self.status, 403);
    assert.equal(self.body.error.code, 'maker_checker');
    // The checker cannot verify AND change the figures in one go.
    assert.equal((await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: checker.token, body: { status: 'VERIFIED', amount: 50 } })).status, 422);
    const ok = await api.request('PATCH', `/cc/finance/transactions/${id}`, { token: checker.token, body: { status: 'VERIFIED' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.verifiedById, checker.id);
    // Verified: locked for everyone, the owner included (cancel and re-record instead).
    for (const token of [maker.token, checker.token, owner]) {
      const r = await api.request('PATCH', `/cc/finance/transactions/${id}`, { token, body: { amount: 999, date: '2026-12-03' } });
      assert.equal(r.status, 422);
      assert.equal(r.body.error.code, 'verified_locked');
    }
    assert.equal((await prisma.financeTransaction.findUniqueOrThrow({ where: { id } })).amount, 4100);
  });

  test('the owner is held to the same rule', async () => {
    const t = await asOwner('POST', '/cc/finance/transactions', { type: 'INCOME', date: '2026-12-02', amount: 10, currency: 'USD', division: 'TRAVEL', category: 'TRIP_BOOKING' });
    assert.equal(t.status, 201);
    assert.equal((await asOwner('PATCH', `/cc/finance/transactions/${t.body.id}`, { status: 'VERIFIED' })).status, 403);
  });

  test('a hand-recorded donation starts pending, counts only once someone else verifies it', async () => {
    const recorder = await staffWith('r49-don-rec', ['donations.*']);
    const verifier = await staffWith('r49-don-ver', ['donations.*']);
    const project = await prisma.impactProject.create({
      data: { title: 'R49 project', slug: `r49-proj-${uniq()}`, category: 'EDUCATION', status: 'ACTIVE', summary: 's', description: 'd', location: 'Arusha', goal: 10_000_000, currency: 'TZS', heroImage: '/x.jpg' },
    });
    const d = await api.request('POST', '/cc/finance/donations', { token: recorder.token, body: { projectId: project.id, amount: 7000, currency: 'TZS', status: 'SUCCEEDED', donorName: 'Cash donor' } });
    assert.equal(d.status, 201);
    assert.equal(d.body.status, 'PENDING');
    assert.equal(d.body.recordedById, recorder.id);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, 0);
    const self = await api.request('PATCH', `/cc/finance/donations/${d.body.id}`, { token: recorder.token, body: { status: 'SUCCEEDED' } });
    assert.equal(self.status, 403);
    assert.equal((await api.request('PATCH', `/cc/finance/donations/${d.body.id}`, { token: verifier.token, body: { amount: 9000 } })).status, 403, 'only the recorder sets the figures');
    assert.equal((await api.request('PATCH', `/cc/finance/donations/${d.body.id}`, { token: verifier.token, body: { status: 'SUCCEEDED' } })).status, 200);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, 7000);
    const locked = await api.request('PATCH', `/cc/finance/donations/${d.body.id}`, { token: recorder.token, body: { amount: 9000 } });
    assert.equal(locked.status, 422);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, 7000);
  });
});

/* ============================ 9. application races, NODE_ENV ============================ */

describe('r49 fix 9: withdraw / complete races and NODE_ENV', () => {
  test('parallel withdrawals give the seats back once; withdrawing after confirmation is refused', async () => {
    const dep = await departure(6);
    const m = await api.register('r49-withdraw');
    const booking = await apply(m.token, dep.id);
    const seatsBefore = (await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } })).seatsBooked;
    const results = await Promise.all([0, 1, 2, 3].map(() => api.request('POST', `/community/applications/${booking.reference}/withdraw`, { token: m.token })));
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','));
    assert.ok(results.every((r) => [200, 409, 422, 503].includes(r.status)));
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } })).seatsBooked, seatsBefore - 1);

    const m2 = await api.register('r49-withdraw-2');
    const b2 = await apply(m2.token, dep.id);
    assert.equal((await asOwner('POST', `/cc/applications/${b2.id}/decision`, { action: 'confirm', reason: 'P-3: owner confirms without payment (test)' })).status, 200);
    const late = await api.request('POST', `/community/applications/${b2.reference}/withdraw`, { token: m2.token });
    assert.equal(late.status, 422);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b2.id } })).status, 'CONFIRMED');
  });

  test('"complete" moves a confirmed booking once', async () => {
    const dep = await departure(6);
    const m = await api.register('r49-complete');
    const b = await apply(m.token, dep.id);
    assert.equal((await asOwner('POST', `/cc/applications/${b.id}/decision`, { action: 'confirm', reason: 'P-3: owner confirms without payment (test)' })).status, 200);
    const results = await Promise.all([0, 1, 2].map(() => asOwner('POST', `/cc/applications/${b.id}/decision`, { action: 'complete' })));
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','));
    assert.ok(results.every((r) => [200, 409, 422, 503].includes(r.status)), results.map((r) => r.status).join(','));
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, 'COMPLETED');
  });

  test('NODE_ENV is trimmed and lower-cased; an unset value stays unset', () => {
    const run = (value: string | undefined) => {
      const childEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined) childEnv[k] = v;
      delete childEnv.NODE_ENV;
      if (value !== undefined) childEnv.NODE_ENV = value;
      childEnv.JWT_SECRET = 'r49-child-secret-0123456789abcdef0123';
      const code = `
        require('dotenv').config = () => ({ parsed: {} });
        const { env } = require('./src/env');
        console.log('RESULT ' + JSON.stringify({ nodeEnv: env.nodeEnv, isProduction: env.isProduction, raw: process.env.NODE_ENV ?? null }));
      `;
      const out = spawnSync(TSX, ['-e', code], { cwd: API_DIR, env: childEnv, encoding: 'utf8', timeout: 60_000 });
      const line = out.stdout.split('\n').find((l) => l.startsWith('RESULT '));
      assert.ok(line, out.stderr.slice(0, 1000));
      return JSON.parse(line!.slice(7));
    };
    assert.deepEqual(run(' Production '), { nodeEnv: 'production', isProduction: true, raw: 'production' });
    assert.deepEqual(run('PRODUCTION'), { nodeEnv: 'production', isProduction: true, raw: 'production' });
    assert.deepEqual(run(undefined), { nodeEnv: 'development', isProduction: false, raw: null });
    assert.deepEqual(run('Test'), { nodeEnv: 'test', isProduction: false, raw: 'test' });
  });
});
