import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { toMajor } from '@enhakkore/shared';
import { ACCOUNTS, DEMO_PASSWORD, type Api, prisma, startApi, waitFor, invitationLinkFor, refundForm } from './helpers';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { setSimulatedPaymentsOverride } from '../src/services/payments/policy';
import { DUMMY_PASSWORD_HASH } from '../src/routes/auth';

/**
 * Round-2 independent retest: payments (C-1, H-4, M-12, M-13, L-9 and the
 * manual-payment / refund paths), password reset vs 2FA (H-3, M-14, M-16,
 * L-1, L-2) and privilege changes (hierarchy, last owner, suspension,
 * step-up). Every test asserts the SECURE outcome: a failing test is a finding.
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
  setSimulatedPaymentsOverride(null);
  await api.close();
});
afterEach(() => setSimulatedPaymentsOverride(null));
beforeEach(() => {
  testOutbox.length = 0;
});

/* --------------------------------- helpers -------------------------------- */

const asOwner = (method: string, p: string, body?: unknown) => api.request(method, p, { token: owner, body, headers: { 'X-Reauth': ownerReauth } });

async function checkoutDeparture(seats = 5) {
  const row = await prisma.tripDate.findFirst({
    where: { trip: { slug: 'arusha-escape', status: 'PUBLISHED' }, startDate: { gt: new Date(Date.now() + 86_400_000) }, status: { notIn: ['CLOSED', 'DEPARTED'] } },
    orderBy: { startDate: 'asc' },
    include: { trip: true },
  });
  assert.ok(row, 'bookable departure');
  await prisma.tripDate.update({ where: { id: row.id }, data: { seatsBooked: Math.max(0, row.capacity - seats), status: 'OPEN', bookingDeadline: null } });
  return row;
}

async function projectFor(currency: string, status = 'ACTIVE') {
  const slug = `rt2-proj-${uniq()}`;
  return prisma.impactProject.create({
    data: { title: 'RT2 project', slug, category: 'EDUCATION', status, summary: 's', description: 'd', location: 'Arusha', goal: 10_000_000, currency, heroImage: '/x.jpg' },
  });
}

function book(token: string, tripDateId: string, extra: Record<string, unknown> = {}) {
  return api.request('POST', '/bookings', {
    token,
    body: { tripDateId, travellers: 1, travellerDetails: [{ fullName: 'RT2 Traveller' }], paymentMethod: 'MOBILE_MONEY', ...extra },
  });
}

async function apply(token: string, departureId: string) {
  const r = await api.request('POST', '/community/trips/apply', {
    token,
    body: { departureId, travellers: [{ fullName: 'RT2 Applicant' }], contactPhone: '+255 700 111 222' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return prisma.booking.findUniqueOrThrow({ where: { reference: r.body.reference } });
}

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await asOwner('POST', '/cc/people/staff', { email, name: `Staff ${prefix}`, roleId: role.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  return { id: created.body.id as string, email, token, password };
}

const sidOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid as string;
async function ageSession(token: string) {
  await prisma.session.update({ where: { id: sidOf(token) }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
}
async function forgetTotpStep(userId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${userId}` } });
}
async function enable2fa(token: string, userId: string) {
  const setup = await api.request('POST', '/auth/2fa/setup', { token });
  assert.equal(setup.status, 200);
  const secret: string = setup.body.secret;
  assert.equal((await api.request('POST', '/auth/2fa/enable', { token, body: { code: totpCode(secret) } })).status, 200);
  await forgetTotpStep(userId);
  return secret;
}
async function resetEmail(email: string) {
  testOutbox.length = 0;
  assert.equal((await api.request('POST', '/auth/forgot-password', { body: { email } })).status, 200);
  const mail = await waitFor(() => testOutbox.find((m) => m.to === email));
  const link = mail.text.match(/reset-password\?token=([^\s]+)/)?.[1];
  const code = mail.text.match(/Your code: (\d{6})/)?.[1];
  assert.ok(link && code, mail.text);
  return { token: decodeURIComponent(link!), code: code! };
}
function wrongTotp(secret: string, seed = 0) {
  const good = new Set([-1, 0, 1].map((s) => totpCode(secret, Date.now() + s * 30000)));
  for (let i = seed; ; i += 1) {
    const c = String(i).padStart(6, '0');
    if (!good.has(c)) return c;
  }
}

async function paidEvent(capacity: number, ticketCapacity: number | null = capacity) {
  const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  const slug = `rt2-evt-${uniq()}`;
  const event = await prisma.event.create({
    data: { slug, title: 'RT2 event', description: 'Paid', startsAt: new Date(Date.now() + 7 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity },
  });
  const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 20000, currency: 'TZS', active: true, capacity: ticketCapacity } });
  return { event, ticket, slug };
}
function register(slug: string, ticketId: string, quantity: number, phone: string, token?: string) {
  return api.request('POST', `/community/events/${slug}/register`, { token, body: { ticketId, quantity, name: 'RT2 Guest', phone } });
}

/** Starts the REAL app in a child process with the given env (local .env ignored) and tries to book and donate. */
function productionChild(envOverrides: Record<string, string | undefined>, depId: string, projectSlug: string) {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) childEnv[k] = v;
  delete childEnv.NODE_ENV;
  delete childEnv.ALLOW_SIMULATED_PAYMENTS;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete childEnv[k];
    else childEnv[k] = v;
  }
  childEnv.JWT_SECRET = 'rt2-child-secret-0123456789abcdef0123';
  childEnv.RT_DEP = depId;
  childEnv.RT_SLUG = projectSlug;
  const code = `
    require('dotenv').config = () => ({ parsed: {} });
    // The Prisma client also reads a developer's apps/api/.env (when it loads
    // and when the client is built); drop anything it added so the variables
    // this case leaves unset stay unset. The payment policy reads them per call.
    const before = new Set(Object.keys(process.env));
    const http = require('node:http');
    const { createApp } = require('./src/app');
    const { prisma } = require('./src/lib/prisma');
    for (const k of Object.keys(process.env)) if (!before.has(k)) delete process.env[k];
    (async () => {
      const server = http.createServer(createApp());
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const base = 'http://127.0.0.1:' + server.address().port + '/api';
      const j = async (m, p, b, t) => {
        const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined });
        return { status: r.status, body: await r.json().catch(() => null) };
      };
      const email = 'rt2-prod-' + Date.now() + Math.random().toString(36).slice(2, 6) + '@test.local';
      const reg = await j('POST', '/auth/register', { name: 'Prod Child', email, password: 'TestPass-123', accountType: 'TRAVELER', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10' });
      const token = reg.body && reg.body.token;
      // Owner decision 2B: bookings need a confirmed email; this case is about payments, so confirm it.
      if (reg.body && reg.body.user) await prisma.user.update({ where: { id: reg.body.user.id }, data: { emailVerifiedAt: new Date() } });
      const dep0 = await prisma.tripDate.findUnique({ where: { id: process.env.RT_DEP } });
      const b0 = await prisma.booking.count(); const d0 = await prisma.donation.count();
      const b = await j('POST', '/bookings', { tripDateId: process.env.RT_DEP, travellers: 1, travellerDetails: [{ fullName: 'Prod Child' }], paymentMethod: 'CARD' }, token);
      const d = await j('POST', '/impact/projects/' + process.env.RT_SLUG + '/donate', { amount: 1000 }, token);
      const dep1 = await prisma.tripDate.findUnique({ where: { id: process.env.RT_DEP } });
      console.log('RESULT ' + JSON.stringify({ reg: reg.status, booking: b.status, bcode: b.body && b.body.error && b.body.error.code, donate: d.status, dcode: d.body && d.body.error && d.body.error.code,
        newBookings: (await prisma.booking.count()) - b0, newDonations: (await prisma.donation.count()) - d0, seatsMoved: dep1.seatsBooked - dep0.seatsBooked }));
      server.close(); await prisma.$disconnect(); process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const out = spawnSync(TSX, ['-e', code], { cwd: API_DIR, env: childEnv, encoding: 'utf8', timeout: 90_000 });
  const line = out.stdout.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `child failed: ${out.stderr.slice(0, 2000)}`);
  return JSON.parse(line!.slice(7));
}

/* ================================ C-1 / H-4 ================================ */

describe('R2 C-1/H-4: simulated money never settles', () => {
  test('R2-P1 real app under NODE_ENV=production (plain, padded/cased, with ALLOW_SIMULATED_PAYMENTS=true): booking and donation 503, nothing written', async () => {
    const dep = await checkoutDeparture(5);
    const project = await projectFor(dep.trip.currency);
    for (const variant of [
      { NODE_ENV: 'production' },
      { NODE_ENV: 'production', ALLOW_SIMULATED_PAYMENTS: 'true' },
      { NODE_ENV: ' Production ', ALLOW_SIMULATED_PAYMENTS: '1' },
      { NODE_ENV: 'staging' },
      { NODE_ENV: undefined },
    ]) {
      const r = productionChild(variant, dep.id, project.slug);
      assert.equal(r.reg, 201, JSON.stringify({ variant, r }));
      assert.equal(r.booking, 503, JSON.stringify({ variant, r }));
      assert.equal(r.bcode, 'payments_unavailable');
      assert.equal(r.donate, 503, JSON.stringify({ variant, r }));
      assert.equal(r.newBookings, 0, JSON.stringify(variant));
      assert.equal(r.newDonations, 0, JSON.stringify(variant));
      assert.equal(r.seatsMoved, 0, JSON.stringify(variant));
    }
    const fresh = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(fresh.raised, 0);
  });

  test('R2-P2 in-process production rules (override false): booking and donation refused, no seat held', async () => {
    setSimulatedPaymentsOverride(false);
    const dep = await checkoutDeparture(3);
    const project = await projectFor(dep.trip.currency);
    const m = await api.register('r2-p2');
    const before = await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } });
    const b = await book(m.token, dep.id, { impactAmount: 5000, impactProjectId: project.id });
    assert.equal(b.status, 503);
    const d = await api.request('POST', `/impact/projects/${project.slug}/donate`, { token: m.token, body: { amount: 1000 } });
    assert.equal(d.status, 503);
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } })).seatsBooked, before.seatsBooked);
    assert.equal(await prisma.donation.count({ where: { userId: m.id } }), 0);
  });

  test('R2-P3 amount/currency edge cases on checkout and standalone gifts are refused', async () => {
    const dep = await checkoutDeparture(5);
    const project = await projectFor(dep.trip.currency);
    const otherCurrency = await projectFor(dep.trip.currency === 'USD' ? 'TZS' : 'USD');
    const draft = await projectFor(dep.trip.currency, 'FUNDED');
    const m = await api.register('r2-p3');
    for (const extra of [
      { impactAmount: 10_000_001, impactProjectId: project.id },
      { impactAmount: -5, impactProjectId: project.id },
      { impactAmount: 1.5, impactProjectId: project.id },
      { impactAmount: '5000', impactProjectId: project.id },
      { impactAmount: 1e308, impactProjectId: project.id },
      { impactAmount: 5000, impactProjectId: otherCurrency.id },
      { impactAmount: 5000, impactProjectId: draft.id },
      { impactAmount: 5000, impactProjectId: 'does-not-exist' },
      { travellers: 21, travellerDetails: Array.from({ length: 21 }, () => ({ fullName: 'Many People' })) },
      { travellers: 2 },
    ]) {
      const r = await book(m.token, dep.id, extra);
      assert.ok(r.status === 400 || r.status === 422, `${JSON.stringify(extra).slice(0, 80)} → ${r.status}`);
    }
    for (const body of [
      { amount: 0 },
      { amount: -100 },
      { amount: 10.5 },
      { amount: '1000' },
      { amount: 10_000_001 },
      { amount: 1000, currency: otherCurrency.currency },
      { amount: 1000, currency: 'XXX' },
    ]) {
      const r = await api.request('POST', `/impact/projects/${project.slug}/donate`, { token: m.token, body });
      assert.ok(r.status === 400 || r.status === 422, `${JSON.stringify(body)} → ${r.status}`);
    }
    assert.equal((await api.request('POST', `/impact/projects/${draft.slug}/donate`, { token: m.token, body: { amount: 1000 } })).status, 422);
    assert.equal((await api.request('POST', `/impact/projects/${project.slug}/donate`, { body: { amount: 1000 } })).status, 401);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, 0);
  });

  test('R2-P4 race: 8 parallel checkouts for the last seat → exactly one confirmed, seats never oversold', async () => {
    const dep = await checkoutDeparture(1);
    const members = await Promise.all(Array.from({ length: 8 }, (_, i) => api.register(`r2-p4-${i}`)));
    const results = await Promise.all(members.map((m) => book(m.token, dep.id)));
    const ok = results.filter((r) => r.status === 201).length;
    assert.equal(ok, 1, results.map((r) => r.status).join(','));
    const after = await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } });
    assert.ok(after.seatsBooked <= after.capacity);
  });

  test('R2-P5 race: 5 parallel traveller cancels + 1 owner refund on a checkout with an impact gift → one refund, gift reversed once', async () => {
    const dep = await checkoutDeparture(3);
    const project = await projectFor(dep.trip.currency);
    const m = await api.register('r2-p5');
    const b = await book(m.token, dep.id, { impactAmount: 7000, impactProjectId: project.id });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    const ref: string = b.body.booking.reference;
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, 7000);
    const calls = [
      ...Array.from({ length: 5 }, () => api.request('POST', `/bookings/${ref}/cancel`, { token: m.token, body: { reason: 'race' } })),
      asOwner('POST', `/admin/bookings/${booking.id}/refund`, { reason: 'race' }),
    ];
    const results = await Promise.all(calls);
    console.log('R2-P5 statuses', results.map((r) => `${r.status}:${r.body?.error?.code ?? ''}`).join(','));
    // A 503 (SQLite busy) is acceptable only if the end state is still consistent (checked below).
    assert.ok(results.every((r) => r.status < 500 || r.status === 503), results.map((r) => r.status).join(','));
    const end = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    console.log('R2-P5 end booking', end.status, end.paymentStatus);
    const p = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(p.raised, 0, `raised ${p.raised}`);
    assert.equal(p.contributorCount, 0);
    const payments = await prisma.payment.findMany({ where: { bookingId: booking.id } });
    assert.equal(payments.length, 1);
    assert.equal(payments[0]!.status, 'REFUNDED');
    const seats = await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } });
    assert.equal(seats.seatsBooked, seats.capacity - 3, 'seats released exactly once');
  });
});

/* ============================ M-12 / receipts / L-9 ============================ */

describe('R2 M-12/L-9: receipts, manual payments and refunds', () => {
  test('R2-R1 race: 8 parallel approve/reject decisions on one receipt → one decision, money counted once', async () => {
    const dep = await checkoutDeparture(5);
    const m = await api.register('r2-r1');
    const booking = await apply(m.token, dep.id);
    const rc = await api.request('POST', `/community/applications/${booking.reference}/receipts`, {
      token: m.token,
      body: { amount: 5000, methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true },
    });
    assert.equal(rc.status, 201);
    const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc.body.reference } });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => asOwner('POST', `/cc/receipts/${receipt.id}/decision`, i % 4 === 3 ? { action: 'reject', note: 'no' } : { action: 'approve' })),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','));
    assert.ok(results.every((r) => r.status === 200 || r.status === 409 || r.status === 422), results.map((r) => r.status).join(','));
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    const manual = await prisma.payment.count({ where: { bookingId: booking.id, provider: 'manual' } });
    const ledger = await prisma.financeTransaction.count({ where: { bookingId: booking.id, type: 'INCOME' } });
    assert.ok((after.amountPaid === 5000 && manual === 1 && ledger === 1) || (after.amountPaid === 0 && manual === 0 && ledger === 0), JSON.stringify({ paid: after.amountPaid, manual, ledger }));
  });

  test('R2-R2 staff cannot approve a receipt on their own application (maker-checker)', async () => {
    const s = await staffWith('r2-r2', ['bookings.view', 'bookings.edit']);
    const dep = await checkoutDeparture(5);
    const booking = await apply(s.token, dep.id);
    const rc = await api.request('POST', `/community/applications/${booking.reference}/receipts`, {
      token: s.token,
      body: { amount: booking.totalAmount, methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true },
    });
    assert.equal(rc.status, 201);
    const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc.body.reference } });
    for (const action of ['approve', 'verify']) {
      const r = await api.request('POST', `/cc/receipts/${receipt.id}/decision`, { token: s.token, body: { action } });
      assert.equal(r.status, 403, `${action} → ${r.status}`);
    }
    for (const action of ['approve', 'confirm']) {
      const r = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: s.token, body: { action } });
      assert.equal(r.status, 403, `decision ${action} → ${r.status}`);
    }
    const pay = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: s.token, body: { amount: toMajor(booking.totalAmount, booking.currency), method: 'CASH', note: 'Paid by the traveller at the office desk.' } });
    assert.equal(pay.status, 403);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status, 'APPLIED');
  });

  test('R2-R3 receipt approval cannot record more than is due (amount override 1e12)', async () => {
    const dep = await checkoutDeparture(5);
    const m = await api.register('r2-r3');
    const booking = await apply(m.token, dep.id);
    const rc = await api.request('POST', `/community/applications/${booking.reference}/receipts`, {
      token: m.token,
      body: { amount: 5000, methodName: 'M-Pesa', transactionRef: `TX${uniq()}`, acceptedTerms: true },
    });
    const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: rc.body.reference } });
    const r = await asOwner('POST', `/cc/receipts/${receipt.id}/decision`, { action: 'approve', amount: 1_000_000_000_000 });
    console.log('R2-R3 approve 1e12 →', r.status, JSON.stringify(r.body).slice(0, 200));
    const r2 = await asOwner('POST', `/cc/receipts/${receipt.id}/decision`, { action: 'approve', amount: 2_000_000_000 });
    console.log('R2-R3 approve 2e9 →', r2.status, JSON.stringify(r2.body).slice(0, 200));
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.ok(r.status < 500 && after.amountPaid <= booking.totalAmount, `approve 1e12 → ${r.status}; approve 2e9 → ${r2.status}; amountPaid ${after.amountPaid} vs total ${booking.totalAmount}`);
  });

  test('R2-R4 manual payments: wrong currency, sub-unit amounts, over the total, and a second full payment are refused', async () => {
    const dep = await checkoutDeparture(5);
    const m = await api.register('r2-r4');
    const booking = await apply(m.token, dep.id);
    const total = toMajor(booking.totalAmount, booking.currency);
    const wrongCur = booking.currency === 'USD' ? 'TZS' : 'USD';
    for (const body of [
      { amount: total, method: 'CASH', note: 'Paid by the traveller at the office desk.', currency: wrongCur },
      { amount: total + 1, method: 'CASH', note: 'Paid by the traveller at the office desk.' },
      { amount: 0.001, method: 'CASH', note: 'Paid by the traveller at the office desk.' },
      { amount: 1e12, method: 'CASH', note: 'Paid by the traveller at the office desk.' },
    ]) {
      const r = await asOwner('POST', `/cc/applications/${booking.id}/payments`, body);
      assert.equal(r.status, 422, `${JSON.stringify(body)} → ${r.status}`);
    }
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: total, method: 'CASH', note: 'Paid by the traveller at the office desk.' })).status, 200);
    const second = await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: total, method: 'CASH', note: 'Paid by the traveller at the office desk.' });
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.ok(after.amountPaid <= after.totalAmount, `second full payment → ${second.status}; amountPaid ${after.amountPaid} of ${after.totalAmount}`);
  });

  test('R2-R5 race: two parallel manual refunds of the full paid amount → refunded once, never negative', async () => {
    const dep = await checkoutDeparture(5);
    const m = await api.register('r2-r5');
    const booking = await apply(m.token, dep.id);
    const total = toMajor(booking.totalAmount, booking.currency);
    assert.equal((await asOwner('POST', `/cc/applications/${booking.id}/payments`, { amount: total, method: 'CASH', note: 'Paid by the traveller at the office desk.' })).status, 200);
    const form = await refundForm(booking.id, { amount: total });
    const results = await Promise.all([0, 1, 2].map(() => asOwner('POST', `/cc/applications/${booking.id}/refund`, form)));
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    const refunds = await prisma.financeTransaction.count({ where: { bookingId: booking.id, type: 'REFUND' } });
    assert.ok(after.amountPaid >= 0 && refunds === 1, `statuses ${results.map((r) => r.status).join(',')}; amountPaid ${after.amountPaid}; refund lines ${refunds}`);
  });

  test('R2-R6 L-9: a VERIFIED ledger line cannot be re-valued without finance.publish', async () => {
    const created = await asOwner('POST', '/cc/finance/transactions', {
      type: 'INCOME', date: '2026-12-01', amount: 100, currency: 'USD', division: 'TRAVEL', category: 'TRIP_BOOKING', status: 'VERIFIED',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const s = await staffWith('r2-r6', ['finance.view', 'finance.create', 'finance.edit']);
    const r = await api.request('PATCH', `/cc/finance/transactions/${created.body.id}`, { token: s.token, body: { amount: 999999 } });
    const row = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: created.body.id } });
    assert.equal(row.amount, toMajor(10000, 'USD') * 100, `PATCH → ${r.status}; amount now ${row.amount}`);
  });

  test('R2-R7 L-9: one person cannot both record and verify money (own transaction / donation)', async () => {
    const s = await staffWith('r2-r7', ['finance.*', 'donations.*']);
    const t = await api.request('POST', '/cc/finance/transactions', {
      token: s.token,
      body: { type: 'INCOME', date: '2026-12-01', amount: 50, currency: 'USD', division: 'TRAVEL', category: 'TRIP_BOOKING' },
    });
    assert.equal(t.status, 201);
    const verify = await api.request('PATCH', `/cc/finance/transactions/${t.body.id}`, { token: s.token, body: { status: 'VERIFIED' } });
    const project = await projectFor('TZS');
    const d = await api.request('POST', '/cc/finance/donations', { token: s.token, body: { projectId: project.id, amount: 5000, currency: 'TZS', status: 'SUCCEEDED', donorName: 'Me' } });
    const raised = (await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised;
    assert.ok(verify.status === 403 && raised === 0, `self-verify transaction → ${verify.status}; self-recorded SUCCEEDED donation → ${d.status}, project raised ${raised}`);
  });
});

/* ============================== M-13 event holds ============================== */

describe('R2 M-13: event ticket holds', () => {
  test('R2-E1 race: 12 parallel signed-in registrations never sell past ticket or event capacity', async () => {
    const { ticket, slug, event } = await paidEvent(5, 5);
    const members = await Promise.all(Array.from({ length: 12 }, (_, i) => api.register(`r2-e1-${i}`)));
    const results = await Promise.all(members.map((m, i) => register(slug, ticket.id, 1, `+2557000${String(10000 + i)}`, m.token)));
    // 503 = SQLite writer-lock busy (database_busy), not an oversell; only capacity matters here.
    assert.ok(results.every((r) => r.status < 500 || r.status === 503), results.map((r) => r.status).join(','));
    const sold = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold;
    const live = await prisma.eventRegistration.aggregate({ where: { eventId: event.id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] } }, _sum: { quantity: true } });
    assert.ok(sold <= 5 && (live._sum.quantity ?? 0) <= 5, `sold ${sold}, live ${live._sum.quantity}`);
  });

  test('R2-E2 an expired unpaid hold is released on the next registration', async () => {
    const { ticket, slug } = await paidEvent(2, 2);
    const a = await api.register('r2-e2a');
    assert.equal((await register(slug, ticket.id, 2, '+255700200001', a.token)).status, 201);
    const b = await api.register('r2-e2b');
    assert.equal((await register(slug, ticket.id, 1, '+255700200002', b.token)).status, 409);
    await prisma.eventRegistration.updateMany({ where: { ticketId: ticket.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    assert.equal((await register(slug, ticket.id, 1, '+255700200002', b.token)).status, 201);
  });

  test('R2-E3 one signed-out person cannot hold a whole paid ticket by changing phone numbers', async () => {
    const { ticket, slug } = await paidEvent(10, 10);
    const statuses: number[] = [];
    for (const phone of ['+255 711 000 001', '+255 711 000 002', '+255 711 000 003']) statuses.push((await register(slug, ticket.id, 5, phone)).status);
    const sold = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold;
    assert.ok(sold < 10, `guest holds ${statuses.join(',')}: ${sold}/10 tickets held unpaid by one anonymous client`);
  });

  test('R2-E4 confirming a registration whose hold expired cannot oversell the ticket', async () => {
    const { ticket, slug, event } = await paidEvent(2, 2);
    const a = await api.register('r2-e4a');
    const ra = await register(slug, ticket.id, 2, '+255700300001', a.token);
    assert.equal(ra.status, 201);
    await prisma.eventRegistration.updateMany({ where: { ticketId: ticket.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    const b = await api.register('r2-e4b');
    assert.equal((await register(slug, ticket.id, 2, '+255700300002', b.token)).status, 201);
    const regA = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: ra.body.reference } });
    assert.equal(regA.status, 'CANCELLED');
    const confirm = await asOwner('POST', `/cc/registrations/${regA.id}/status`, { status: 'CONFIRMED', reason: 'P-3: owner confirms without payment (test)' });
    const live = await prisma.eventRegistration.aggregate({ where: { eventId: event.id, status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] } }, _sum: { quantity: true } });
    assert.ok((live._sum.quantity ?? 0) <= 2, `confirm → ${confirm.status}; live tickets ${live._sum.quantity}/2`);
  });

  test('R2-E5 staff cannot confirm or record payment on their own registration', async () => {
    const s = await staffWith('r2-e5', ['events.view', 'events.edit']);
    const { ticket, slug } = await paidEvent(5, 5);
    const r = await register(slug, ticket.id, 1, '+255700400001', s.token);
    assert.equal(r.status, 201);
    const reg = await prisma.eventRegistration.findFirstOrThrow({ where: { reference: r.body.reference } });
    assert.equal((await api.request('POST', `/cc/registrations/${reg.id}/status`, { token: s.token, body: { status: 'CONFIRMED' } })).status, 403);
    assert.equal((await api.request('POST', `/cc/registrations/${reg.id}/payments`, { token: s.token, body: { amount: 20000, method: 'CASH', note: 'Paid in cash at the office desk.' } })).status, 403);
  });
});

/* ======================== booking state races (applications) ======================== */

describe('R2 booking state: withdraw vs confirm', () => {
  test('R2-B1 race: member withdraw vs team confirm → consistent seats and no chat access on a cancelled booking', async () => {
    const dep = await checkoutDeparture(10);
    const problems: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const m = await api.register(`r2-b1-${i}`);
      const booking = await apply(m.token, dep.id);
      const seatsBefore = (await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } })).seatsBooked - 1;
      await Promise.all([
        api.request('POST', `/community/applications/${booking.reference}/withdraw`, { token: m.token }),
        asOwner('POST', `/cc/applications/${booking.id}/decision`, { action: 'confirm', reason: 'P-3: owner confirms without payment (test)' }),
      ]);
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      const seats = (await prisma.tripDate.findUniqueOrThrow({ where: { id: dep.id } })).seatsBooked;
      const conv = await prisma.conversation.findUnique({ where: { tripDateId: dep.id } });
      const inChat = conv ? !!(await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: conv.id, userId: m.id } } })) : false;
      const expectedSeats = after.status === 'CONFIRMED' ? seatsBefore + 1 : seatsBefore;
      if (seats !== expectedSeats || (after.status !== 'CONFIRMED' && inChat)) problems.push(`#${i} status ${after.status} seats ${seats} (want ${expectedSeats}) inChat ${inChat}`);
      // reset for next round
      if (after.status === 'CONFIRMED' || inChat) {
        await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
        if (conv) await prisma.conversationMember.deleteMany({ where: { conversationId: conv.id, userId: m.id } });
      }
      await prisma.tripDate.update({ where: { id: dep.id }, data: { seatsBooked: seatsBefore } });
    }
    assert.deepEqual(problems, []);
  });
});

/* ================================ H-3 / reset ================================ */

describe('R2 H-3/M-14/L-1/L-2: password reset, 2FA and sessions', () => {
  test('R2-A1 2FA account: link reset needs the authenticator code; success kills every old session', async () => {
    const m = await api.register('r2-a1');
    const secret = await enable2fa(m.token, m.id);
    const second = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: totpCode(secret) } });
    assert.equal(second.status, 200);
    await forgetTotpStep(m.id);
    const { token } = await resetEmail(m.email);
    for (const totpCodeValue of [undefined, '', wrongTotp(secret)]) {
      const r = await api.request('POST', '/auth/reset-password', { body: { token, password: 'NewPass-123456', totpCode: totpCodeValue } });
      assert.equal(r.status, 401, JSON.stringify(r.body));
      assert.equal(r.body.token, undefined);
    }
    assert.equal((await api.request('POST', '/auth/reset-password/check', { body: { token } })).body.valid, true);
    const ok = await api.request('POST', '/auth/reset-password', { body: { token, password: 'NewPass-123456', totpCode: totpCode(secret) } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    for (const old of [m.token, second.body.token]) assert.equal((await api.request('GET', '/auth/session', { token: old })).status, 401);
    assert.equal((await api.request('GET', '/auth/session', { token: ok.body.token })).status, 200);
    // Replayed link and replayed code both dead.
    await forgetTotpStep(m.id);
    assert.equal((await api.request('POST', '/auth/reset-password', { body: { token, password: 'Another-123456', totpCode: totpCode(secret) } })).status, 422);
  });

  test('R2-A2 2FA account: code reset with the right email code but no / wrong TOTP opens no session', async () => {
    const m = await api.register('r2-a2');
    const secret = await enable2fa(m.token, m.id);
    const { code } = await resetEmail(m.email);
    const none = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'NewPass-123456' } });
    assert.equal(none.status, 401);
    const wrong = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'NewPass-123456', totpCode: wrongTotp(secret) } });
    assert.equal(wrong.status, 401);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(await bcrypt.compare('TestPass-123', user.passwordHash), 'password unchanged');
  });

  test('R2-A3 race: 25 parallel wrong reset codes → at most 5 counted, then the right code is locked out', async () => {
    const m = await api.register('r2-a3');
    const { code } = await resetEmail(m.email);
    const wrongs = Array.from({ length: 25 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'));
    const results = await Promise.all(wrongs.map((c) => api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code: c, password: 'NewPass-123456' } })));
    assert.ok(results.every((r) => r.status === 422), results.map((r) => r.status).join(','));
    const rec = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id, codeHash: { not: null } }, orderBy: { createdAt: 'desc' } });
    assert.ok(rec.attempts <= 5, `attempts ${rec.attempts}`);
    const right = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'NewPass-123456' } });
    assert.equal(right.status, 422, `right code after lockout → ${right.status}`);
  });

  test('R2-A4 per-account reset ceiling: at most 5 emailed codes per hour even with the cooldown dodged', async () => {
    const m = await api.register('r2-a4');
    testOutbox.length = 0;
    for (let i = 0; i < 8; i += 1) {
      await api.request('POST', '/auth/forgot-password', { body: { email: m.email } });
      await new Promise((r) => setTimeout(r, 150));
      // Move every token out of the 60-second cooldown, still inside the hour.
      await prisma.passwordResetToken.updateMany({ where: { userId: m.id }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    }
    await new Promise((r) => setTimeout(r, 300));
    const sent = testOutbox.filter((mail) => mail.to === m.email).length;
    assert.ok(sent <= 5, `sent ${sent}`);
  });

  test('R2-A5 L-2: one TOTP code works once across login, step-up and reset', async () => {
    const m = await api.register('r2-a5');
    const secret = await enable2fa(m.token, m.id);
    const c = totpCode(secret);
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: c } });
    assert.equal(login.status, 200);
    const relog = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: c } });
    assert.equal(relog.status, 401);
    const step = await api.request('POST', '/auth/reauth', { token: login.body.token, body: { password: 'TestPass-123', code: c } });
    assert.equal(step.status, 401);
    const { token } = await resetEmail(m.email);
    const reset = await api.request('POST', '/auth/reset-password', { body: { token, password: 'NewPass-123456', totpCode: c } });
    assert.equal(reset.status, 401);
    // Previous-step code (inside drift window) also refused once a later step was used.
    const prev = totpCode(secret, Date.now() - 30_000);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: prev } })).status, 401);
    // Parallel replay of a fresh code: only one wins.
    await forgetTotpStep(m.id);
    const fresh = totpCode(secret);
    const par = await Promise.all([0, 1, 2, 3].map(() => api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: fresh } })));
    assert.equal(par.filter((r) => r.status === 200).length, 1, par.map((r) => r.status).join(','));
  });

  test('R2-A6 race: the same link + valid TOTP sent twice in parallel resets once', async () => {
    const m = await api.register('r2-a6');
    const secret = await enable2fa(m.token, m.id);
    const { token } = await resetEmail(m.email);
    const c = totpCode(secret);
    const res = await Promise.all([0, 1, 2].map((i) => api.request('POST', '/auth/reset-password', { body: { token, password: `Racer-${i}-123456`, totpCode: c } })));
    assert.equal(res.filter((r) => r.status === 200).length, 1, res.map((r) => r.status).join(','));
  });

  test('R2-A7 L-1: the dummy hash is a real bcrypt hash with the stored cost; unknown-email logins are not instant', async () => {
    const member = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.grace } });
    assert.equal(bcrypt.getRounds(DUMMY_PASSWORD_HASH), bcrypt.getRounds(member.passwordHash));
    const time = async (email: string) => {
      const t = performance.now();
      await api.request('POST', '/auth/login', { body: { email, password: 'wrong-password-x' } });
      return performance.now() - t;
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      known.push(await time(ACCOUNTS.grace));
      unknown.push(await time(`nobody-${uniq()}@nowhere.test`));
    }
    const med = (a: number[]) => a.sort((x, y) => x - y)[2]!;
    assert.ok(med(unknown) > med(known) * 0.5, `unknown ${med(unknown).toFixed(1)}ms vs known ${med(known).toFixed(1)}ms`);
  });

  test('R2-A8 M-16: a staff password link is emailed, never returned; team and owner targets refused for staff', async () => {
    const s = await staffWith('r2-a8', ['members.view', 'members.edit']);
    const target = await api.register('r2-a8-target');
    const r = await api.request('POST', `/cc/people/people/${target.id}/password-link`, { token: s.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!JSON.stringify(r.body).includes('token='), JSON.stringify(r.body));
    assert.ok(testOutbox.some((mail) => mail.to === target.email && mail.text.includes('reset-password?token=')));
    const otherStaff = await staffWith('r2-a8-other', ['members.view']);
    const ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
    assert.equal((await api.request('POST', `/cc/people/people/${otherStaff.id}/password-link`, { token: s.token })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/people/${ownerId}/password-link`, { token: s.token })).status, 403);
    // A link for a 2FA member is still not enough on its own.
    const m2 = await api.register('r2-a8-2fa');
    await enable2fa(m2.token, m2.id);
    testOutbox.length = 0;
    assert.equal((await api.request('POST', `/cc/people/people/${m2.id}/password-link`, { token: s.token })).status, 200);
    const mail = testOutbox.find((x) => x.to === m2.email)!;
    const link = decodeURIComponent(mail.text.match(/reset-password\?token=([^\s]+)/)![1]!);
    assert.equal((await api.request('POST', '/auth/reset-password', { body: { token: link, password: 'Taken-over-123' } })).status, 401);
  });

  test('R2-A9 step-up cannot be skipped by changing the password (2FA account, stale session, no TOTP)', async () => {
    // A second (demo-flagged, so owner-count rules are unaffected) owner account with two-factor sign-in on.
    const email = `r2-a9-owner-${uniq()}@test.local`;
    const user = await prisma.user.create({ data: { email, name: 'RT2 Owner', role: 'ADMIN', isDemo: true, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
    const first = await api.request('POST', '/auth/login', { body: { email, password: 'OwnerPass-123' } });
    assert.equal(first.status, 200);
    const secret = await enable2fa(first.body.token, user.id);
    const login = await api.request('POST', '/auth/login', { body: { email, password: 'OwnerPass-123', code: totpCode(secret) } });
    assert.equal(login.status, 200);
    await ageSession(login.body.token);
    const blocked = await api.request('POST', '/cc/people/roles', { token: login.body.token, body: { name: `r2-a9-${uniq()}`, permissions: ['*'] } });
    assert.equal(blocked.status, 403, 'stale session must re-authenticate');
    assert.equal((await api.request('POST', '/auth/reauth', { token: login.body.token, body: { password: 'OwnerPass-123' } })).status, 401, 'step-up demands the TOTP code');
    // Same holder of password-only knowledge, via the change-password route:
    const changed = await api.request('POST', '/auth/password', { token: login.body.token, body: { currentPassword: 'OwnerPass-123', newPassword: 'OwnerPass-456' } });
    const after = changed.body?.token
      ? await api.request('POST', '/cc/people/roles', { token: changed.body.token, body: { name: `r2-a9-bypass-${uniq()}`, permissions: ['*'] } })
      : { status: changed.status };
    await prisma.user.update({ where: { id: user.id }, data: { role: 'TRAVELER', status: 'SUSPENDED' } });
    assert.equal(after.status, 403, `change-password → ${changed.status}; sensitive owner action with the new token (no TOTP given) → ${after.status}`);
  });
});

/* ===================== privileges: hierarchy, owners, suspension ===================== */

describe('R2 privileges', () => {
  test('R2-H1 staff cannot suspend a peer with equal access; a superior needs fresh re-auth; suspension revokes sessions', async () => {
    const perms = ['members.view', 'members.edit', 'staff.view', 'staff.edit'];
    const a = await staffWith('r2-h1a', perms);
    const b = await staffWith('r2-h1b', perms);
    assert.equal((await api.request('POST', `/cc/people/members/${b.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'peer attack' } })).status, 403);
    const boss = await staffWith('r2-h1boss', [...perms, 'security.view']);
    await ageSession(boss.token);
    const stale = await api.request('POST', `/cc/people/members/${b.id}/status`, { token: boss.token, body: { status: 'SUSPENDED', reason: 'needs reauth' } });
    assert.equal(stale.status, 403);
    assert.equal(stale.body.error.code, 'reauth_required');
    const step = await api.request('POST', '/auth/reauth', { token: boss.token, body: { password: boss.password } });
    assert.equal(step.status, 200);
    const ok = await api.request('POST', `/cc/people/members/${b.id}/status`, { token: boss.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { status: 'SUSPENDED', reason: 'legit' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await api.request('GET', '/auth/session', { token: b.token })).status, 401);
    // The subordinate cannot strike back at the boss, and nobody changes their own status.
    assert.equal((await api.request('POST', `/cc/people/members/${boss.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'revenge' } })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/members/${a.id}/status`, { token: a.token, body: { status: 'ACTIVE', reason: 'myself' } })).status, 400);
    // Reactivation does not resurrect revoked sessions.
    assert.equal((await api.request('POST', `/cc/people/members/${b.id}/status`, { token: boss.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { status: 'ACTIVE', reason: 'back' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: b.token })).status, 401);
  });

  test('R2-H2 race: two real owners suspending each other at the same moment never leave zero active owners', async () => {
    const mk = async (tag: string) => {
      const email = `r2-h2-${tag}-${uniq()}@test.local`;
      const u = await prisma.user.create({ data: { email, name: `Owner ${tag}`, role: 'ADMIN', isDemo: false, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
      const t = (await api.request('POST', '/auth/login', { body: { email, password: 'OwnerPass-123' } })).body.token as string;
      return { id: u.id, token: t };
    };
    // Only these two may count as real owners for the duration.
    const others = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false, status: 'ACTIVE' }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: true } });
    const problems: string[] = [];
    try {
      for (let round = 0; round < 3; round += 1) {
        const a = await mk(`a${round}`);
        const b = await mk(`b${round}`);
        const [ra, rb] = await Promise.all([
          api.request('POST', `/admin/users/${b.id}/status`, { token: a.token, body: { status: 'SUSPENDED', reason: 'race' } }),
          api.request('POST', `/admin/users/${a.id}/status`, { token: b.token, body: { status: 'SUSPENDED', reason: 'race' } }),
        ]);
        const active = await prisma.user.count({ where: { role: 'ADMIN', isDemo: false, status: 'ACTIVE' } });
        if (active < 1) problems.push(`round ${round}: ${ra.status}/${rb.status} → ${active} active owners`);
        if (ra.status >= 500 || rb.status >= 500) problems.push(`round ${round}: 5xx ${ra.status}/${rb.status}`);
        await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { role: 'TRAVELER', status: 'SUSPENDED' } });
      }
    } finally {
      await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: false } });
    }
    assert.deepEqual(problems, []);
  });

  test('R2-H3 the last real owner cannot be suspended, even by another (demo) owner', async () => {
    const email = `r2-h3-${uniq()}@test.local`;
    const others = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false, status: 'ACTIVE' }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: true } });
    const u = await prisma.user.create({ data: { email, name: 'Only Owner', role: 'ADMIN', isDemo: false, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
    try {
      const r = await asOwner('POST', `/admin/users/${u.id}/status`, { status: 'SUSPENDED', reason: 'lockout' });
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).status, 'ACTIVE');
    } finally {
      await prisma.user.update({ where: { id: u.id }, data: { role: 'TRAVELER', status: 'SUSPENDED' } });
      await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { isDemo: false } });
    }
  });

  test('R2-H4 staff with full booking powers cannot cancel/refund a traveller\'s checkout booking through member/owner routes', async () => {
    const s = await staffWith('r2-h4', ['bookings.*', 'finance.*']);
    const dep = await checkoutDeparture(3);
    const m = await api.register('r2-h4-m');
    const b = await book(m.token, dep.id);
    assert.equal(b.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: b.body.booking.reference } });
    assert.equal((await api.request('POST', `/bookings/${booking.reference}/cancel`, { token: s.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: s.token, body: { reason: 'x' } })).status, 403);
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status, 'CONFIRMED');
  });

  test('R2-H5 a suspended member\'s live token, step-up token and socket-free REST calls are all dead at once', async () => {
    const s = await staffWith('r2-h5', ['members.view', 'members.edit']);
    const m = await api.register('r2-h5-m');
    const step = await api.request('POST', '/auth/reauth', { token: m.token, body: { password: 'TestPass-123' } });
    assert.equal(step.status, 200);
    assert.equal((await api.request('POST', `/cc/people/members/${m.id}/status`, { token: s.token, body: { status: 'SUSPENDED', reason: 'abuse' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token, headers: { 'X-Reauth': step.body.reauthToken } })).status, 401);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } })).status, 403);
    // Reset email for a suspended account is not issued, and a pre-issued link stops working.
    testOutbox.length = 0;
    await api.request('POST', '/auth/forgot-password', { body: { email: m.email } });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(testOutbox.filter((x) => x.to === m.email).length, 0);
  });

  test('R2-H6 session revocation respects the hierarchy; removing team access signs the person out', async () => {
    const peer1 = await staffWith('r2-h6a', ['security.view', 'security.edit', 'members.view']);
    const peer2 = await staffWith('r2-h6b', ['security.view', 'security.edit', 'members.view']);
    const boss = await staffWith('r2-h6boss', ['security.view', 'security.edit', 'members.view', 'members.edit']);
    assert.equal((await api.request('POST', `/cc/people/security/users/${peer2.id}/revoke-all`, { token: peer1.token })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/security/users/${boss.id}/revoke-all`, { token: peer1.token })).status, 403);
    assert.equal((await api.request('POST', `/cc/people/security/sessions/${sidOf(boss.token)}/revoke`, { token: peer1.token })).status, 403);
    assert.equal((await api.request('GET', '/auth/session', { token: boss.token })).status, 200);
    const removed = await asOwner('PATCH', `/cc/people/staff/${peer2.id}`, { roleIds: [] });
    assert.equal(removed.status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: peer2.token })).status, 401);
    const back = await api.request('GET', '/cc/people/staff', { token: (await api.request('POST', '/auth/login', { body: { email: peer2.email, password: peer2.password } })).body.token });
    assert.equal(back.status, 403);
  });
});
