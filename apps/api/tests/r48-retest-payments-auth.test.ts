import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { ACCOUNTS, type Api, openDeparture, prisma, startApi, waitFor, invitationLinkFor } from './helpers';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { MAX_CONTRIBUTION, setSimulatedPaymentsOverride } from '../src/services/payments/policy';
import { confirmBooking } from '../src/services/bookings';
import { MAX_CODE_ATTEMPTS } from '../src/services/passwordReset';

/**
 * Independent retest (attack tests) of the fixes for C-1, H-4, H-3 and the
 * privilege-change / last-admin / suspension items. Written without reference
 * to the fixers' own tests' reasoning; each test tries to break a fix.
 */

let api: Api;
let owner: string;
let ownerId: string;
const API_DIR = path.resolve(__dirname, '..');
const TSX = path.resolve(API_DIR, '../../node_modules/.bin/tsx');

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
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

function book(token: string, tripDateId: string, extra: Record<string, unknown> = {}) {
  return api.request('POST', '/bookings', {
    token,
    body: { tripDateId, travellers: 1, travellerDetails: [{ fullName: 'Retest Traveller' }], paymentMethod: 'MOBILE_MONEY', ...extra },
  });
}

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
    body: { departureId, travellers: [{ fullName: 'Retest Applicant' }], contactPhone: '+255 700 222 444' },
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  return applied.body.reference as string;
}

async function submitReceipt(token: string, ref: string, amount = 5000) {
  const receipt = await api.request('POST', `/community/applications/${ref}/receipts`, {
    token,
    body: { amount, methodName: 'M-Pesa', transactionRef: `TX${Math.random().toString(36).slice(2, 8)}`, payerPhone: '0712345678', acceptedTerms: true },
  });
  assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
  return (await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: receipt.body.reference } })).id;
}

/** Runs the payment policy in a separate process with the given environment (real NODE_ENV, not the test hook). */
function policyIn(envOverrides: Record<string, string | undefined>, useTestHook = false) {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) childEnv[k] = v;
  delete childEnv.NODE_ENV;
  delete childEnv.ALLOW_SIMULATED_PAYMENTS;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete childEnv[k];
    else childEnv[k] = v;
  }
  childEnv.JWT_SECRET = 'retest-only-secret-0123456789abcdef';
  // Keep the child hermetic: a developer's apps/api/.env must not fill in the
  // variables a case deliberately leaves unset (dotenv never overrides set ones).
  const code = `
    require('dotenv').config = () => ({ parsed: {} });
    const p = require('./src/services/payments/policy');
    const { MockPaymentGateway } = require('./src/services/payments/mock');
    ${useTestHook ? 'p.setSimulatedPaymentsOverride(true);' : ''}
    const mock = new MockPaymentGateway();
    const fakeLive = { name: 'mock', isLive: true };
    const sim = { status: 'SUCCEEDED', providerRef: 'SIM-1', simulated: true };
    console.log('RESULT ' + JSON.stringify({
      allowed: p.simulatedPaymentsAllowed(),
      usable: p.gatewayUsable(mock),
      settlesMock: p.chargeSettles(mock, sim),
      settlesLiveButSimulated: p.chargeSettles(fakeLive, sim),
      refundSimulated: p.refundableThroughGateway(mock, { provider: 'mock', simulated: true, providerRef: 'SIM-1' }),
    }));
  `;
  const out = spawnSync(TSX, ['-e', code], { cwd: API_DIR, env: childEnv, encoding: 'utf8' });
  const line = out.stdout.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `child failed: ${out.stderr}`);
  return JSON.parse(line!.slice(7)) as { allowed: boolean; usable: boolean; settlesMock: boolean; settlesLiveButSimulated: boolean; refundSimulated: boolean };
}

/* ============================== C-1 / H-4 policy ============================== */

describe('RT C-1/H-4: simulated payments under real environment settings', () => {
  test('RT-P1 NODE_ENV=production + ALLOW_SIMULATED_PAYMENTS=true + test override(true): still refused', () => {
    const r = policyIn({ NODE_ENV: 'production', ALLOW_SIMULATED_PAYMENTS: 'true' }, true);
    assert.deepEqual(r, { allowed: false, usable: false, settlesMock: false, settlesLiveButSimulated: false, refundSimulated: false });
  });

  test('RT-P2 NODE_ENV variants without the opt-in flag: refused', () => {
    for (const ne of ['Production', 'PRODUCTION', 'prod', 'staging', ' production', '']) {
      const r = policyIn({ NODE_ENV: ne });
      assert.equal(r.allowed, false, `NODE_ENV=${JSON.stringify(ne)}`);
      assert.equal(r.settlesMock, false);
    }
  });

  test('RT-P3 NODE_ENV="Production" / " PRODUCTION " (wrong case, padded) + ALLOW_SIMULATED_PAYMENTS=true: refused', () => {
    // Hardened: production detection is case-insensitive and trimmed, and the opt-in flag never applies in production.
    for (const ne of ['Production', ' PRODUCTION ', 'production\n']) {
      const r = policyIn({ NODE_ENV: ne, ALLOW_SIMULATED_PAYMENTS: 'true' });
      assert.deepEqual(r, { allowed: false, usable: false, settlesMock: false, settlesLiveButSimulated: false, refundSimulated: false }, `NODE_ENV=${JSON.stringify(ne)}`);
    }
  });

  test('RT-P4 NODE_ENV unset or unrecognised: refused (fail closed) unless ALLOW_SIMULATED_PAYMENTS=true', () => {
    for (const ne of [undefined, '', 'staging', 'dev']) {
      const r = policyIn({ NODE_ENV: ne });
      assert.equal(r.allowed, false, `NODE_ENV=${JSON.stringify(ne)}`);
      assert.equal(r.settlesMock, false);
    }
    const optedIn = policyIn({ NODE_ENV: undefined, ALLOW_SIMULATED_PAYMENTS: 'true' });
    assert.equal(optedIn.allowed, true);
    assert.equal(optedIn.settlesMock, true);
    assert.equal(policyIn({ NODE_ENV: 'staging', ALLOW_SIMULATED_PAYMENTS: 'true' }).allowed, true);
    // Recognised local environments still simulate, in any case.
    assert.equal(policyIn({ NODE_ENV: 'development' }).allowed, true);
    assert.equal(policyIn({ NODE_ENV: ' Test ' }).allowed, true);
  });

  test('RT-P5 ALLOW_SIMULATED_PAYMENTS=false turns simulation off even in test/development', () => {
    assert.equal(policyIn({ NODE_ENV: 'development', ALLOW_SIMULATED_PAYMENTS: 'false' }).allowed, false);
    assert.equal(policyIn({ NODE_ENV: 'test', ALLOW_SIMULATED_PAYMENTS: '0' }).allowed, false);
  });
});

describe('RT C-1: booking route', () => {
  test('RT-B1 production rules: every variant of POST /bookings is refused before a seat is held', async () => {
    setSimulatedPaymentsOverride(false);
    const departure = await openDeparture('zanzibar-escape', 3);
    const t = await api.register('rt-prod-book');
    const variants = [
      {},
      { paymentMethod: 'MOCK' },
      { paymentMethod: 'CARD', paymentInstrument: '4242424242424242' },
      { paymentMethod: 'BANK_TRANSFER' },
      { travellers: 20, travellerDetails: Array.from({ length: 20 }, (_, i) => ({ fullName: `T ${i}` })) },
    ];
    for (const v of variants) {
      const r = await book(t.token, departure.id, v);
      assert.ok(r.status === 503 || r.status === 422 || r.status === 400, `${JSON.stringify(v)} → ${r.status}`);
    }
    assert.equal(await prisma.booking.count({ where: { userId: t.id } }), 0);
    assert.equal(await prisma.conversationMember.count({ where: { userId: t.id } }), 0);
    const after = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(after.seatsBooked, departure.seatsBooked);
  });

  test('RT-B2 impact amount: negative, float, huge, string and no-project are refused (test mode)', async () => {
    const departure = await openDeparture('zanzibar-escape', 3);
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const t = await api.register('rt-impact-amt');
    for (const impactAmount of [-1000, 1.5, MAX_CONTRIBUTION + 1, 1e15, '5000', Number.MAX_SAFE_INTEGER]) {
      const r = await book(t.token, departure.id, { impactAmount, impactProjectId: project.id });
      assert.ok(r.status === 422 || r.status === 400, `impactAmount=${impactAmount} → ${r.status}`);
    }
    assert.equal(await prisma.booking.count({ where: { userId: t.id } }), 0);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, project.raised);
  });

  test('RT-B3 impact to a project in another currency or a paused project is refused (test mode)', async () => {
    const departure = await openDeparture('zanzibar-escape', 3);
    const base = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const other = await prisma.impactProject.create({
      data: { ...stripProject(base), slug: `rt-usd-${Date.now()}`, title: 'RT USD', currency: base.currency === 'USD' ? 'EUR' : 'USD', raised: 0, contributorCount: 0 },
    });
    const paused = await prisma.impactProject.create({
      data: { ...stripProject(base), slug: `rt-paused-${Date.now()}`, title: 'RT paused', status: 'PAUSED', raised: 0, contributorCount: 0 },
    });
    const t = await api.register('rt-impact-cur');
    assert.equal((await book(t.token, departure.id, { impactAmount: 1000, impactProjectId: other.id })).status, 400);
    assert.equal((await book(t.token, departure.id, { impactAmount: 1000, impactProjectId: paused.id })).status, 400);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: other.id } })).raised, 0);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: paused.id } })).raised, 0);
  });

  test('RT-B4 cancelling twice (sequential and 4-way parallel) releases seats once, refunds once, reverses impact once', async () => {
    const departure = await openDeparture('zanzibar-escape', 4);
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const t = await api.register('rt-cancel2');
    const booked = await book(t.token, departure.id, { impactAmount: 2000, impactProjectId: project.id });
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    const ref = booked.body.booking.reference as string;
    const mid = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(mid.raised, project.raised + 2000);
    const seatsMid = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;

    const results = await Promise.all([1, 2, 3, 4].map(() => api.request('POST', `/bookings/${ref}/cancel`, { token: t.token, body: {} })));
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 200).length, 1, statuses.join(','));
    const again = await api.request('POST', `/bookings/${ref}/cancel`, { token: t.token, body: {} });
    assert.equal(again.status, 409);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id, status: 'REFUNDED' } }), 1);
    assert.equal((await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked, seatsMid - 1);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } })).raised, project.raised, 'impact reversed exactly once');
  });

  test('RT-B5 confirmBooking racing itself records one donation; a cancelled booking is never revived', async () => {
    const departureId = await arushaDeparture();
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const t = await api.register('rt-confirm-race');
    const ref = await apply(t.token, departureId);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => confirmBooking(booking.id, project.id, 1500)));
    const trues = results.filter((r) => r.status === 'fulfilled' && r.value === true).length;
    assert.equal(trues, 1, JSON.stringify(results.map((r) => r.status === 'fulfilled' ? r.value : String(r.reason))));
    assert.equal(await prisma.donation.count({ where: { bookingId: booking.id } }), 1);

    const t2 = await api.register('rt-confirm-dead');
    const ref2 = await apply(t2.token, departureId);
    assert.equal((await api.request('POST', `/community/applications/${ref2}/withdraw`, { token: t2.token })).status, 200);
    const b2 = await prisma.booking.findUniqueOrThrow({ where: { reference: ref2 } });
    await assert.rejects(confirmBooking(b2.id, null, 0), /cannot be confirmed/);
    assert.notEqual((await prisma.booking.findUniqueOrThrow({ where: { id: b2.id } })).status, 'CONFIRMED');
  });

  test('RT-B6 legacy refund refuses a payment taken by a different gateway', async () => {
    const departure = await openDeparture('zanzibar-escape', 3);
    const t = await api.register('rt-othergw');
    const booked = await book(t.token, departure.id);
    assert.equal(booked.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });
    await prisma.payment.create({
      data: { bookingId: booking.id, method: 'CARD', provider: 'stripe', providerRef: 'pi_123', amount: 100, currency: booking.currency, status: 'SUCCEEDED', simulated: false, settledAt: new Date(), createdAt: new Date(Date.now() + 1000) },
    });
    const r = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'x' } });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'manual_refund_required');
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id, status: 'REFUNDED' } }), 0);
  });

  test('RT-B7 legacy admin refund of a checkout with an impact contribution reverses the impact total', async () => {
    const departure = await openDeparture('zanzibar-escape', 3);
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const t = await api.register('rt-refund-impact');
    const booked = await book(t.token, departure.id, { impactAmount: 3000, impactProjectId: project.id });
    assert.equal(booked.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });
    const r = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'refund test' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    const donation = await prisma.donation.findFirstOrThrow({ where: { bookingId: booking.id } });
    assert.equal(donation.status, 'REFUNDED', `donation still ${donation.status}; project raised ${after.raised} vs before ${project.raised}`);
    assert.equal(after.raised, project.raised);
  });
});

function stripProject(p: Record<string, unknown>) {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = p as Record<string, unknown>;
  return rest as any;
}

describe('RT H-4: standalone donations', () => {
  const slug = 'classroom-block-morogoro';

  test('RT-D1 signed out: refused, nothing recorded', async () => {
    const before = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    const r = await api.request('POST', `/impact/projects/${slug}/donate`, { body: { amount: 5000, donorEmail: 'x@y.z', paymentMethod: 'MOBILE_MONEY' } });
    assert.equal(r.status, 401);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { slug } })).raised, before.raised);
  });

  test('RT-D2 production rules: refused for every method; total and donation rows unchanged', async () => {
    setSimulatedPaymentsOverride(false);
    const t = await api.register('rt-don-prod');
    const before = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    for (const paymentMethod of ['MOBILE_MONEY', 'CARD', 'MOCK', 'BANK_TRANSFER']) {
      const r = await api.request('POST', `/impact/projects/${slug}/donate`, { token: t.token, body: { amount: 5000, paymentMethod } });
      assert.equal(r.status, 503, `${paymentMethod} → ${r.status}`);
    }
    assert.equal(await prisma.donation.count({ where: { userId: t.id } }), 0);
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    assert.equal(after.raised, before.raised);
    assert.equal(after.contributorCount, before.contributorCount);
  });

  test('RT-D3 bad amounts and currencies refused (test mode)', async () => {
    const t = await api.register('rt-don-amt');
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    const foreign = project.currency === 'USD' ? 'EUR' : 'USD';
    for (const body of [
      { amount: 0 },
      { amount: -5000 },
      { amount: 10.5 },
      { amount: '5000' },
      { amount: MAX_CONTRIBUTION + 1 },
      { amount: 1e300 },
      { amount: 5000, currency: foreign },
      { amount: 5000, currency: foreign.toLowerCase() },
      { amount: 5000, currency: 'XX' },
    ]) {
      const r = await api.request('POST', `/impact/projects/${slug}/donate`, { token: t.token, body: { paymentMethod: 'MOBILE_MONEY', ...body } });
      assert.ok(r.status === 400 || r.status === 422, `${JSON.stringify(body)} → ${r.status}`);
    }
    assert.equal(await prisma.donation.count({ where: { userId: t.id } }), 0);
    assert.equal((await prisma.impactProject.findUniqueOrThrow({ where: { slug } })).raised, project.raised);
  });

  test('RT-D4 a lowercase own currency is normalised; a declined (…13) charge does not move the total', async () => {
    const t = await api.register('rt-don-ok');
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    const ok = await api.request('POST', `/impact/projects/${slug}/donate`, { token: t.token, body: { amount: 1000, currency: project.currency.toLowerCase(), paymentMethod: 'MOBILE_MONEY' } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const declined = await api.request('POST', `/impact/projects/${slug}/donate`, { token: t.token, body: { amount: 1013, paymentMethod: 'MOBILE_MONEY' } });
    assert.equal(declined.status, 402);
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    assert.equal(after.raised, project.raised + 1000);
  });

  test('RT-D5 closed project: COMPLETED (and FUNDED) projects should refuse contributions', async () => {
    const base = await prisma.impactProject.findUniqueOrThrow({ where: { slug } });
    const done = await prisma.impactProject.create({ data: { ...stripProject(base), slug: `rt-done-${Date.now()}`, title: 'RT done', status: 'COMPLETED', raised: 0, contributorCount: 0 } });
    const t = await api.register('rt-don-closed');
    const r = await api.request('POST', `/impact/projects/${done.slug}/donate`, { token: t.token, body: { amount: 1000, paymentMethod: 'MOBILE_MONEY' } });
    assert.ok(r.status === 422 || r.status === 409, `COMPLETED project accepted a contribution: ${r.status}`);
  });
});

/* ========================== receipts / maker-checker ========================== */

describe('RT M-12/L-9: receipt approval and self-approval', () => {
  test('RT-R1 zero, negative and float approval amounts are refused', async () => {
    const departureId = await arushaDeparture();
    const t = await api.register('rt-amt-approve');
    const ref = await apply(t.token, departureId);
    const receiptId = await submitReceipt(t.token, ref);
    for (const amount of [0, -5000, 10.5, 1e13]) {
      const r = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount } });
      assert.ok(r.status === 422 || r.status === 400, `amount ${amount} → ${r.status}`);
    }
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { reference: ref } })).amountPaid, 0);
  });

  test('RT-R2 approve/reject racing: exactly one decision wins; a rejected receipt cannot then be approved', async () => {
    const departureId = await arushaDeparture();
    const t = await api.register('rt-mixed-race');
    const ref = await apply(t.token, departureId);
    const receiptId = await submitReceipt(t.token, ref);
    const results = await Promise.all([
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'reject', note: 'nope' } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'reject', note: 'nope' } }),
    ]);
    const b = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    const rc = await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receiptId } });
    const detail = `${results.map((r) => `${r.status}:${r.body?.error?.code ?? ''}`).join(',')} | receipt=${rc.status} paid=${b.amountPaid} booking=${b.status} payments=${await prisma.payment.count({ where: { bookingId: b.id } })}`;
    assert.ok(results.filter((r) => r.status === 200).length <= 1, detail);
    // Note only (SQLite lock contention can turn a committed decision into a 500): money integrity is what is asserted.
    console.log(`[RT-R2] ${detail}`);
    assert.ok(!(rc.status === 'APPROVED' && b.amountPaid === 0), `approved receipt with no money: ${detail}`);
    assert.ok(b.amountPaid === 0 || b.amountPaid === 5000);
    assert.ok((await prisma.payment.count({ where: { bookingId: b.id } })) <= 1);
  });

  test('RT-R3 approving a receipt on a withdrawn booking records no money', async () => {
    const departureId = await arushaDeparture();
    const t = await api.register('rt-closed-approve');
    const ref = await apply(t.token, departureId);
    const receiptId = await submitReceipt(t.token, ref);
    assert.equal((await api.request('POST', `/community/applications/${ref}/withdraw`, { token: t.token })).status, 200);
    const r = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } });
    assert.equal(r.status, 422);
    const b = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal(b.amountPaid, 0);
    assert.equal(await prisma.payment.count({ where: { bookingId: b.id } }), 0);
  });

  test('RT-R4 self-approval through the other door: staff record a manual payment on their OWN application', async () => {
    const departureId = await arushaDeparture();
    const ref = await apply(owner, departureId);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    try {
      const r = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: owner, body: { amount: 999999, method: 'CASH', note: 'paid myself' } });
      assert.equal(r.status, 403, `staff recorded money on their own booking: ${r.status} → booking ${(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status}`);
    } finally {
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    }
  });

  test('RT-R5 self-approval through the other door: staff "confirm" their OWN application with no money', async () => {
    const departureId = await arushaDeparture();
    const ref = await apply(owner, departureId);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    try {
      const r = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action: 'confirm' } });
      assert.equal(r.status, 403, `staff confirmed their own application: ${r.status}`);
    } finally {
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    }
  });
});

describe('RT L-9: maker-checker as a STAFF account (not the owner)', () => {
  test('RT-R6 a STAFF member with bookings.* confirms their OWN application without paying', async () => {
    const departureId = await arushaDeparture();
    const s = await staffWith('rt-self-confirm', ['bookings.*']);
    const ref = await apply(s.token, departureId);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    try {
      const r = await api.request('POST', `/cc/applications/${booking.id}/decision`, { token: s.token, body: { action: 'confirm' } });
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      assert.equal(r.status, 403, `staff self-confirm → ${r.status}, booking ${after.status}, paid ${after.amountPaid}`);
    } finally {
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    }
  });
});

describe('RT M-13: paid event holds', () => {
  test('RT-E1 a guest stacks unpaid holds by reformatting the same phone number', async () => {
    const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
    const slug = `rt-hold-${Date.now().toString(36)}`;
    const event = await prisma.event.create({
      data: { slug, title: 'RT hold', description: 'Paid', startsAt: new Date(Date.now() + 7 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE', capacity: 60 },
    });
    const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 20000, currency: 'TZS', active: true, capacity: 60 } });
    const phones = ['+255712000999', '+255 712 000 999', '255712000999', '+255-712-000-999'];
    // Round 2 (M-13): a signed-out guest cannot hold paid tickets at all...
    for (const phone of phones) {
      const r = await api.request('POST', `/community/events/${slug}/register`, { body: { ticketId: ticket.id, quantity: 20, name: 'Guest Holder', phone } });
      assert.equal(r.status, 401, phone);
    }
    // ...and separate accounts reformatting the same number still get only one hold.
    const statuses: number[] = [];
    for (const [i, phone] of phones.entries()) {
      const m = await api.register(`rt-e1-${i}`);
      const r = await api.request('POST', `/community/events/${slug}/register`, { token: m.token, body: { ticketId: ticket.id, quantity: 20, name: 'Guest Holder', phone } });
      statuses.push(r.status);
    }
    const sold = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold;
    assert.equal(statuses.filter((s) => s === 201).length, 1, `holds created: ${statuses.join(',')}; tickets held unpaid: ${sold}/60`);
  });
});

/* ================================ H-3 / TOTP ================================ */

async function forgetTotpStep(userId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${userId}` } });
}

async function memberWith2fa(prefix: string) {
  const m = await api.register(prefix);
  const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token });
  assert.equal(setup.status, 200);
  const secret: string = setup.body.secret;
  assert.equal((await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(secret) } })).status, 200);
  await forgetTotpStep(m.id);
  return { ...m, secret };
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

function wrongCode(secret: string, n = 0) {
  const good = new Set([-1, 0, 1].map((s) => totpCode(secret, Date.now() + s * 30000)));
  let i = n;
  for (;;) {
    const c = String(i).padStart(6, '0');
    if (!good.has(c)) return c;
    i += 1;
  }
}

describe('RT H-3: password reset vs two-factor', () => {
  test('RT-A1 link route: no code, empty code, whitespace code, wrong code → no session; password unchanged', async () => {
    const m = await memberWith2fa('rt-link');
    const { token } = await resetEmail(m.email);
    for (const totp of [undefined, '', '   ', 'abcdef', wrongCode(m.secret), '0000000']) {
      const r = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345', ...(totp === undefined ? {} : { totpCode: totp }) } });
      assert.ok([401, 400, 422].includes(r.status), `totp=${JSON.stringify(totp)} → ${r.status}`);
      assert.equal(r.body?.token, undefined);
    }
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(await bcrypt.compare('TestPass-123', stored.passwordHash));
  });

  test('RT-A2 code route: no code / wrong code → no session; email code + TOTP → works, and 2FA is still required at next sign-in', async () => {
    const m = await memberWith2fa('rt-code');
    // Token staleness is judged in whole seconds; step past the second the member's token was issued in.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const { code } = await resetEmail(m.email);
    const noTotp = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345' } });
    assert.equal(noTotp.status, 401);
    assert.equal(noTotp.body.token, undefined);
    const bad = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345', totpCode: wrongCode(m.secret) } });
    assert.equal(bad.status, 401);
    const good = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'NewPass-12345', totpCode: totpCode(m.secret) } });
    assert.equal(good.status, 200, JSON.stringify(good.body));
    assert.ok(good.body.token);
    // The old session is dead.
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401, 'old session dead after reset');
    // 2FA remains on.
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'NewPass-12345' } });
    assert.equal(login.status, 401);
    assert.equal(login.body.error.code, 'two_factor_required');
  });

  test('RT-A3 TOTP replay across flows: a code used to sign in cannot finish a reset (same step or earlier step)', async () => {
    const m = await memberWith2fa('rt-replay');
    const now = totpCode(m.secret);
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: now } });
    assert.equal(login.status, 200);
    const { token } = await resetEmail(m.email);
    const replay = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345', totpCode: now } });
    assert.equal(replay.status, 401, 'same code replayed');
    const earlier = totpCode(m.secret, Date.now() - 30000);
    if (earlier !== now) {
      const prev = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345', totpCode: earlier } });
      assert.equal(prev.status, 401, 'earlier-step code after a later one was used');
    }
    // Reuse of a login code at login is refused too.
    const again = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code: now } });
    assert.equal(again.status, 401);
  });

  test('RT-A4 brute force on the link route: 20 parallel TOTP guesses use at most the limit, then even the right code is refused', async () => {
    const m = await memberWith2fa('rt-brute-link');
    const { token } = await resetEmail(m.email);
    const guesses = await Promise.all(
      Array.from({ length: 20 }, (_, i) => api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345', totpCode: wrongCode(m.secret, i * 7 + 1) } })),
    );
    assert.equal(guesses.filter((g) => g.status === 200).length, 0);
    const rec = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(rec.attempts <= MAX_CODE_ATTEMPTS, `attempts=${rec.attempts}`);
    const right = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345', totpCode: totpCode(m.secret) } });
    assert.notEqual(right.status, 200, 'link is dead after the limit');
  });

  test('RT-A5 brute force on the code route: right email code + 20 parallel TOTP guesses use at most the limit', async () => {
    const m = await memberWith2fa('rt-brute-code');
    const { code } = await resetEmail(m.email);
    const guesses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345', totpCode: wrongCode(m.secret, i * 11 + 3) } }),
      ),
    );
    assert.equal(guesses.filter((g) => g.status === 200).length, 0);
    const rec = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(rec.attempts <= MAX_CODE_ATTEMPTS, `attempts=${rec.attempts}`);
    const right = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345', totpCode: totpCode(m.secret) } });
    assert.notEqual(right.status, 200);
  });

  test('RT-A6 brute force of the 6-digit email code: 30 parallel guesses, at most the limit compared, right code then refused', async () => {
    const m = await api.register('rt-brute-email');
    const { code } = await resetEmail(m.email);
    const guesses = await Promise.all(
      Array.from({ length: 30 }, (_, i) => {
        const g = String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0');
        return api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code: g, password: 'Hijack-12345' } });
      }),
    );
    assert.equal(guesses.filter((g) => g.status === 200).length, 0);
    const rec = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(rec.attempts <= MAX_CODE_ATTEMPTS, `attempts=${rec.attempts}`);
    const right = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345' } });
    assert.notEqual(right.status, 200);
  });

  test('RT-A7 the reset link and the code are one record: using the link kills the code (and vice versa)', async () => {
    const m = await memberWith2fa('rt-both');
    const { token, code } = await resetEmail(m.email);
    const viaLink = await api.request('POST', '/auth/reset-password', { body: { token, password: 'NewPass-12345', totpCode: totpCode(m.secret) } });
    assert.equal(viaLink.status, 200, JSON.stringify(viaLink.body));
    await forgetTotpStep(m.id);
    const viaCode = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'Hijack-12345', totpCode: totpCode(m.secret) } });
    assert.notEqual(viaCode.status, 200);
  });

  test('RT-A8 a staff-created password link for a 2FA account still needs the authenticator code', async () => {
    const m = await memberWith2fa('rt-pwlink-2fa');
    const r = await api.request('POST', `/cc/people/people/${m.id}/password-link`, { token: owner, body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mail = await waitFor(() => testOutbox.find((x) => x.to === m.email && /reset-password\?token=/.test(x.text)));
    const token = decodeURIComponent(mail.text.match(/reset-password\?token=([^\s]+)/)![1]!);
    const noCode = await api.request('POST', '/auth/reset-password', { body: { token, password: 'Hijack-12345' } });
    assert.equal(noCode.status, 401);
  });

  test('RT-A9 (L-1) unknown-email login takes comparable time to a wrong password on a real account', async () => {
    const m = await api.register('rt-timing');
    const time = async (email: string) => {
      const s = process.hrtime.bigint();
      await api.request('POST', '/auth/login', { body: { email, password: 'wrong-password-1' } });
      return Number(process.hrtime.bigint() - s) / 1e6;
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      known.push(await time(m.email));
      unknown.push(await time(`nobody-${Date.now()}-${i}@test.local`));
    }
    const med = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
    assert.ok(med(unknown) > med(known) * 0.4, `unknown ${med(unknown)}ms vs known ${med(known)}ms`);
  });
});

/* ======================== Re-authentication (step-up) ======================== */

const sidOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid as string;
async function ageSession(token: string) {
  await prisma.session.update({ where: { id: sidOf(token) }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
}
const reauthKey = () => createHash('sha256').update('test-only-secret:reauth').digest('hex');

describe('RT L-3: step-up token abuse', () => {
  test('RT-S1 expired, other-user, other-session, wrong-typ, alg:none and session tokens are all refused as X-Reauth', async () => {
    const login = await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!' } });
    const token: string = login.body.token;
    await ageSession(token);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    const other = await api.register('rt-reauth-other');
    const forged = {
      expired: jwt.sign({ sub: payload.sub, sid: payload.sid, typ: 'reauth', exp: Math.floor(Date.now() / 1000) - 5 }, reauthKey(), { algorithm: 'HS256' }),
      otherUser: jwt.sign({ sub: other.id, sid: payload.sid, typ: 'reauth' }, reauthKey(), { algorithm: 'HS256', expiresIn: 600 }),
      otherSession: jwt.sign({ sub: payload.sub, sid: 'not-this-session', typ: 'reauth' }, reauthKey(), { algorithm: 'HS256', expiresIn: 600 }),
      wrongTyp: jwt.sign({ sub: payload.sub, sid: payload.sid, typ: 'session' }, reauthKey(), { algorithm: 'HS256', expiresIn: 600 }),
      sessionKey: jwt.sign({ sub: payload.sub, sid: payload.sid, typ: 'reauth' }, 'test-only-secret', { algorithm: 'HS256', expiresIn: 600 }),
      algNone: `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: payload.sub, sid: payload.sid, typ: 'reauth', exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url')}.`,
      sessionToken: token,
    };
    for (const [name, value] of Object.entries(forged)) {
      const r = await api.request('POST', '/cc/people/roles', { token, headers: { 'X-Reauth': value }, body: { name: `RT-${name}-${Date.now()}`, permissions: [] } });
      assert.equal(r.status, 403, `${name} → ${r.status}`);
      assert.equal(r.body.error.code, 'reauth_required', name);
    }
  });

  test('RT-S2 a member\'s own valid step-up token cannot be used by the owner session (bound to user + session)', async () => {
    const m = await api.register('rt-reauth-member');
    const step = await api.request('POST', '/auth/reauth', { token: m.token, body: { password: 'TestPass-123' } });
    assert.equal(step.status, 200);
    const login = await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!' } });
    await ageSession(login.body.token);
    const r = await api.request('POST', '/cc/people/roles', { token: login.body.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { name: `RT-borrow-${Date.now()}`, permissions: [] } });
    assert.equal(r.status, 403);
    // And a member with a step-up token is still not an admin.
    const m2 = await api.request('POST', '/cc/people/roles', { token: m.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { name: `RT-member-${Date.now()}`, permissions: ['*'] } });
    assert.equal(m2.status, 403);
  });

  test('RT-S3 /auth/reauth: a wrong password is refused and gives no token; a stolen step-up token dies with its session', async () => {
    const login = await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!' } });
    const token: string = login.body.token;
    assert.equal((await api.request('POST', '/auth/reauth', { token, body: { password: 'nope' } })).status, 400);
    const step = await api.request('POST', '/auth/reauth', { token, body: { password: 'Enhakkore2026!' } });
    assert.equal(step.status, 200);
    await api.request('POST', '/auth/logout', { token });
    const r = await api.request('POST', '/cc/people/roles', { token, headers: { 'X-Reauth': step.body.reauthToken }, body: { name: `RT-dead-${Date.now()}`, permissions: [] } });
    assert.equal(r.status, 401);
  });

  test('RT-S4 team accounts cannot mint a "fresh" session via /auth/session/renew to skip re-authentication', async () => {
    const login = await api.request('POST', '/auth/login', { body: { email: ACCOUNTS.admin, password: 'Enhakkore2026!', remember: true } });
    await ageSession(login.body.token);
    const renew = await api.request('POST', '/auth/session/renew', { token: login.body.token });
    assert.equal(renew.status, 403);
  });
});

/* ===================== Privileges: owner, last admin, suspension ===================== */

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  const token = await api.login(email, password);
  return { id: created.body.id as string, email, token, password, roleId: role.id };
}

describe('RT item 5: owner and last-admin protection', () => {
  test('RT-O1 a STAFF account holding "*" cannot demote, suspend, reset, sign out or re-role the owner', async () => {
    const s = await staffWith('rt-star', ['*']);
    const attempts: Array<[string, string, unknown]> = [
      ['PATCH', `/cc/people/staff/${ownerId}`, { roleIds: [] }],
      ['PATCH', `/cc/people/staff/${ownerId}`, { roleIds: [s.roleId] }],
      ['POST', '/cc/people/staff', { email: ACCOUNTS.admin, roleId: s.roleId }],
      ['POST', `/cc/people/members/${ownerId}/status`, { status: 'SUSPENDED', reason: 'takeover' }],
      ['POST', `/admin/users/${ownerId}/status`, { status: 'SUSPENDED', reason: 'takeover' }],
      ['POST', `/cc/people/people/${ownerId}/password-link`, {}],
      ['POST', `/cc/people/people/${ownerId}/two-factor/reset`, { reason: 'lost my phone honestly' }],
      ['POST', `/cc/people/security/users/${ownerId}/revoke-all`, {}],
      ['PATCH', `/cc/people/roles/${s.roleId}`, { permissions: ['*'] }],
      ['POST', '/cc/people/roles', { name: `RT-star-${Date.now()}`, permissions: ['*'] }],
    ];
    for (const [method, p, body] of attempts) {
      const r = await api.request(method, p, { token: s.token, body });
      assert.ok([400, 403].includes(r.status), `${method} ${p} → ${r.status} ${JSON.stringify(r.body)}`);
    }
    const ownerRow = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    assert.equal(ownerRow.role, 'ADMIN');
    assert.equal(ownerRow.status, 'ACTIVE');
    assert.ok((await prisma.session.count({ where: { userId: ownerId, revokedAt: null } })) > 0);
  });

  test('RT-O2 one owner cannot demote another through the staff routes', async () => {
    const other = await prisma.user.create({ data: { email: `rt-owner2-${Date.now()}@test.local`, name: 'RT Owner 2', role: 'ADMIN', passwordHash: 'x', isDemo: true } });
    try {
      const r1 = await api.request('PATCH', `/cc/people/staff/${other.id}`, { token: owner, body: { roleIds: [] } });
      const r2 = await api.request('POST', '/cc/people/staff', { token: owner, body: { email: other.email, roleIds: [] } });
      assert.ok([400, 403, 422].includes(r1.status), `PATCH → ${r1.status}`);
      assert.ok([400, 403, 422].includes(r2.status), `POST → ${r2.status}`);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).role, 'ADMIN');
    } finally {
      await prisma.user.delete({ where: { id: other.id } });
    }
  });

  test('RT-O3 last admin race: two real owners suspend each other at the same moment', async () => {
    const realOthers = await prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: true } });
    const pw = 'RaceOwner-12345';
    const hash = await bcrypt.hash(pw, 4);
    const stamp = Date.now();
    const a = await prisma.user.create({ data: { email: `rt-race-a-${stamp}@test.local`, name: 'Race A', role: 'ADMIN', passwordHash: hash } });
    const b = await prisma.user.create({ data: { email: `rt-race-b-${stamp}@test.local`, name: 'Race B', role: 'ADMIN', passwordHash: hash } });
    let bothSucceeded = 0;
    let rounds = 0;
    try {
      for (let i = 0; i < 5; i += 1) {
        rounds += 1;
        await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { status: 'ACTIVE' } });
        const ta = (await api.request('POST', '/auth/login', { body: { email: a.email, password: pw } })).body.token;
        const tb = (await api.request('POST', '/auth/login', { body: { email: b.email, password: pw } })).body.token;
        assert.ok(ta && tb);
        const [ra, rb] = await Promise.all([
          api.request('POST', `/admin/users/${b.id}/status`, { token: ta, body: { status: 'SUSPENDED' } }),
          api.request('POST', `/admin/users/${a.id}/status`, { token: tb, body: { status: 'SUSPENDED' } }),
        ]);
        const active = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', isDemo: false } });
        if (active === 0) bothSucceeded += 1;
        void ra;
        void rb;
      }
      assert.equal(bothSucceeded, 0, `no active real owner left in ${bothSucceeded}/${rounds} rounds`);
    } finally {
      await prisma.session.deleteMany({ where: { userId: { in: [a.id, b.id] } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: [a.id, b.id] } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: [a.id, b.id] } } }).catch(async () => {
        await prisma.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { role: 'TRAVELER', status: 'SUSPENDED', isDemo: true } });
      });
      await prisma.user.updateMany({ where: { id: { in: realOthers.map((o) => o.id) } }, data: { isDemo: false } });
    }
  });
});

describe('RT suspension and role assignment', () => {
  test('RT-U1 a suspended member cannot be lifted by being given a staff role (POST /staff)', async () => {
    const m = await api.register('rt-susp-promote');
    assert.equal((await api.request('POST', `/cc/people/members/${m.id}/status`, { token: owner, body: { status: 'SUSPENDED', reason: 'abuse test' } })).status, 200);
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Finance Manager' } });
    const r = await api.request('POST', '/cc/people/staff', { token: owner, body: { email: m.email, roleId: role.id } });
    assert.ok([403, 422].includes(r.status), `→ ${r.status}`);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(row.status, 'SUSPENDED');
    assert.equal(row.role, 'TRAVELER');
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } })).status === 200, false);
  });

  test('RT-U2 a suspended STAFF given new roles (PATCH /staff/:id) stays suspended and signed out', async () => {
    const s = await staffWith('rt-susp-staff', ['members.view']);
    assert.equal((await api.request('POST', `/cc/people/members/${s.id}/status`, { token: owner, body: { status: 'SUSPENDED', reason: 'suspend staff' } })).status, 200);
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'Finance Manager' } });
    const r = await api.request('PATCH', `/cc/people/staff/${s.id}`, { token: owner, body: { roleIds: [role.id] } });
    assert.ok(r.status < 500, `→ ${r.status}`);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: s.id } })).status, 'SUSPENDED');
    assert.equal((await api.request('GET', '/auth/session', { token: s.token })).status, 401);
    assert.notEqual((await api.request('POST', '/auth/login', { body: { email: s.email, password: s.password } })).status, 200);
    // Password reset does not get a suspended account back either.
    await api.request('POST', '/auth/forgot-password', { body: { email: s.email } });
    assert.equal(testOutbox.filter((x) => x.to === s.email && /Your code/.test(x.text)).length, 0, 'no reset email to a suspended account');
  });

  test('RT-U3 a lesser staff cannot reactivate a suspended higher-ranked staff', async () => {
    const high = await staffWith('rt-high', ['members.*', 'staff.*', 'security.*', 'finance.*']);
    const low = await staffWith('rt-low', ['members.*', 'staff.*']);
    assert.equal((await api.request('POST', `/cc/people/members/${high.id}/status`, { token: owner, body: { status: 'SUSPENDED', reason: 'suspend high' } })).status, 200);
    const r = await api.request('POST', `/cc/people/members/${high.id}/status`, { token: low.token, body: { status: 'ACTIVE', reason: 'let me back' } });
    assert.equal(r.status, 403);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: high.id } })).status, 'SUSPENDED');
  });

  test('RT-U4 sessions do not survive suspension (cc route, legacy admin route, role revocation) nor come back on reactivation', async () => {
    const m = await api.register('rt-sess-cc');
    assert.equal((await api.request('POST', `/cc/people/members/${m.id}/status`, { token: owner, body: { status: 'SUSPENDED', reason: 'session test' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401);
    assert.equal((await api.request('POST', '/auth/session/renew', { token: m.token })).status, 401);
    assert.equal((await api.request('POST', `/cc/people/members/${m.id}/status`, { token: owner, body: { status: 'ACTIVE', reason: 'reactivate' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401, 'old token stays dead after reactivation');

    const m2 = await api.register('rt-sess-admin');
    assert.equal((await api.request('POST', `/admin/users/${m2.id}/status`, { token: owner, body: { status: 'SUSPENDED' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m2.token })).status, 401);
    assert.equal((await api.request('POST', `/admin/users/${m2.id}/status`, { token: owner, body: { status: 'ACTIVE' } })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m2.token })).status, 401);

    const s = await staffWith('rt-sess-revoke', ['members.view']);
    assert.equal((await api.request('GET', '/cc/people/members', { token: s.token })).status, 200);
    assert.equal((await api.request('PATCH', `/cc/people/staff/${s.id}`, { token: owner, body: { roleIds: [] } })).status, 200);
    assert.equal((await api.request('GET', '/cc/people/members', { token: s.token })).status, 401);
  });
});
