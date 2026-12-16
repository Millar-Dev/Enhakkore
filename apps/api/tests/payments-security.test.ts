import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { departureStatus } from '@enhakkore/shared';
import { env } from '../src/env';
import { paymentGateway } from '../src/services/payments';
import {
  MAX_CONTRIBUTION,
  chargeSettles,
  refundableThroughGateway,
  setSimulatedPaymentsOverride,
  simulatedPaymentsAllowed,
} from '../src/services/payments/policy';
import { releaseBooking } from '../src/services/bookings';
import { ACCOUNTS, type Api, openDeparture, prisma, startApi } from './helpers';

/**
 * Security regression tests for the payment and booking paths (audit C-1,
 * H-4, M-7, M-11, M-12, M-13, L-6, L-9). The suite runs as NODE_ENV=test, where
 * the simulator may settle; tests that prove production behaviour switch the
 * simulation policy off with setSimulatedPaymentsOverride(false), which is
 * exactly what production does unconditionally.
 */

let api: Api;
let owner: string;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setSimulatedPaymentsOverride(null);
  await api.close();
});
afterEach(() => setSimulatedPaymentsOverride(null));

function book(token: string, tripDateId: string, extra: Record<string, unknown> = {}) {
  return api.request('POST', '/bookings', {
    token,
    body: { tripDateId, travellers: 1, travellerDetails: [{ fullName: 'Test Traveller' }], paymentMethod: 'MOBILE_MONEY', ...extra },
  });
}

async function arushaDeparture() {
  const page = await api.request('GET', '/public/trips/arusha-escape');
  const departure = page.body.departures.find((item: { bookable: boolean }) => item.bookable);
  assert.ok(departure, 'a bookable Arusha departure');
  // Keep room for every application these tests make.
  await prisma.tripDate.update({ where: { id: departure.id }, data: { seatsBooked: 0, status: 'OPEN' } });
  return departure.id as string;
}

async function applyAndSubmitReceipt(token: string, departureId: string, amount = 5000) {
  const applied = await api.request('POST', '/community/trips/apply', {
    token,
    body: { departureId, travellers: [{ fullName: 'Receipt Traveller' }], contactPhone: '+255 700 222 333' },
  });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const ref = applied.body.reference as string;
  const receipt = await api.request('POST', `/community/applications/${ref}/receipts`, {
    token,
    body: { amount, methodName: 'M-Pesa', transactionRef: `TX${Math.random().toString(36).slice(2, 8)}`, payerPhone: '0712345678', acceptedTerms: true, country: 'Tanzania' },
  });
  assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
  const row = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: receipt.body.reference } });
  return { ref, receiptId: row.id };
}

describe('payment policy guard', () => {
  test('simulation is allowed in the test run, refused when switched off, and never in production', () => {
    assert.equal(simulatedPaymentsAllowed(), true);
    setSimulatedPaymentsOverride(false);
    assert.equal(simulatedPaymentsAllowed(), false);

    const wasProduction = env.isProduction;
    try {
      (env as { isProduction: boolean }).isProduction = true;
      setSimulatedPaymentsOverride(true);
      assert.equal(simulatedPaymentsAllowed(), false, 'no switch lets the simulator settle money in production');
      const gateway = paymentGateway();
      const simulatedSuccess = { status: 'SUCCEEDED' as const, providerRef: 'SIM-1', simulated: true, message: '', raw: {} };
      assert.equal(chargeSettles(gateway, simulatedSuccess), false);
      assert.equal(refundableThroughGateway(gateway, { provider: 'mock', simulated: true, providerRef: 'SIM-1' }), false);
    } finally {
      (env as { isProduction: boolean }).isProduction = wasProduction;
    }
  });

  test('a manual payment is never refundable through a gateway', () => {
    const gateway = paymentGateway();
    assert.equal(refundableThroughGateway(gateway, { provider: 'manual', simulated: false, providerRef: 'QK12' }), false);
    assert.equal(refundableThroughGateway(gateway, { provider: 'mock', simulated: true, providerRef: 'SIM-2' }), true, 'test mode: the simulator refunds its own simulated charge');
  });
});

describe('C-1: bookings under production payment rules', () => {
  test('POST /bookings with only the simulator is refused and creates nothing', async () => {
    setSimulatedPaymentsOverride(false);
    const departure = await openDeparture('mikumi-adventure');
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const traveller = await api.register('prod-booker');

    const result = await book(traveller.token, departure.id, { impactAmount: 10_000, impactProjectId: project.id });

    assert.equal(result.status, 503, JSON.stringify(result.body));
    assert.equal(result.body.error.code, 'payments_unavailable');
    assert.match(result.body.error.message, /receipt/);
    assert.equal(await prisma.booking.count({ where: { userId: traveller.id } }), 0, 'no booking');
    assert.equal(await prisma.payment.count({ where: { booking: { userId: traveller.id } } }), 0, 'no payment');
    assert.equal(await prisma.donation.count({ where: { userId: traveller.id } }), 0, 'no donation');
    assert.equal(await prisma.conversationMember.count({ where: { userId: traveller.id, conversation: { tripDateId: departure.id } } }), 0, 'no chat access');
    const after = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(after.seatsBooked, departure.seatsBooked, 'no seat held');
    const projectAfter = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(projectAfter.raised, project.raised, 'impact total unchanged');
  });

  test('parallel booking attempts in production mode all fail and hold no seats', async () => {
    setSimulatedPaymentsOverride(false);
    const departure = await openDeparture('zanzibar-escape', 3);
    const traveller = await api.register('prod-flood');
    const results = await Promise.all([1, 2, 3].map(() => book(traveller.token, departure.id)));
    assert.deepEqual(results.map((r) => r.status), [503, 503, 503]);
    const after = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(after.seatsBooked, departure.seatsBooked);
  });

  test('a forged, oversized impact amount is refused', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const project = await prisma.impactProject.findUniqueOrThrow({ where: { slug: 'classroom-block-morogoro' } });
    const traveller = await api.register('inflate');
    const result = await book(traveller.token, departure.id, { impactAmount: MAX_CONTRIBUTION + 1, impactProjectId: project.id });
    assert.ok([400, 422].includes(result.status), `got ${result.status}`);
    const projectAfter = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(projectAfter.raised, project.raised);
    assert.equal(await prisma.booking.count({ where: { userId: traveller.id } }), 0);
  });

  test('a contribution aimed at a draft or unknown project is refused', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const traveller = await api.register('forged-project');
    const unknown = await book(traveller.token, departure.id, { impactAmount: 1000, impactProjectId: 'not-a-project' });
    assert.equal(unknown.status, 400);
    const draft = await prisma.impactProject.findFirst({ where: { status: 'DRAFT' } });
    if (draft) {
      const result = await book(traveller.token, departure.id, { impactAmount: 1000, impactProjectId: draft.id });
      assert.equal(result.status, 400);
    }
    assert.equal(await prisma.booking.count({ where: { userId: traveller.id } }), 0);
  });
});

describe('H-4: standalone donations', () => {
  test('an anonymous (signed-out) donation is refused and records nothing', async () => {
    const project = await prisma.impactProject.findFirstOrThrow({ where: { status: 'ACTIVE' } });
    const before = await prisma.donation.count({ where: { projectId: project.id } });
    const result = await api.request('POST', `/impact/projects/${project.slug}/donate`, {
      body: { amount: 5000, currency: project.currency, donorEmail: 'fake@example.com', paymentMethod: 'MOBILE_MONEY' },
    });
    assert.equal(result.status, 401);
    assert.equal(await prisma.donation.count({ where: { projectId: project.id } }), before);
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(after.raised, project.raised);
  });

  test('production rules: a simulated donation is refused and the total does not move', async () => {
    setSimulatedPaymentsOverride(false);
    const project = await prisma.impactProject.findFirstOrThrow({ where: { status: 'ACTIVE' } });
    const donor = await api.register('prod-donor');
    const result = await api.request('POST', `/impact/projects/${project.slug}/donate`, {
      token: donor.token,
      body: { amount: 5000, paymentMethod: 'MOBILE_MONEY' },
    });
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'payments_unavailable');
    assert.equal(await prisma.donation.count({ where: { userId: donor.id } }), 0);
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(after.raised, project.raised);
    assert.equal(after.contributorCount, project.contributorCount);
  });

  test('a forged huge amount or a foreign currency is refused', async () => {
    const project = await prisma.impactProject.findFirstOrThrow({ where: { status: 'ACTIVE' } });
    const donor = await api.register('forger');
    const huge = await api.request('POST', `/impact/projects/${project.slug}/donate`, {
      token: donor.token,
      body: { amount: MAX_CONTRIBUTION + 1, paymentMethod: 'MOBILE_MONEY' },
    });
    assert.ok([400, 422].includes(huge.status), `got ${huge.status}`);
    const foreign = await api.request('POST', `/impact/projects/${project.slug}/donate`, {
      token: donor.token,
      body: { amount: 5000, currency: project.currency === 'USD' ? 'EUR' : 'USD', paymentMethod: 'MOBILE_MONEY' },
    });
    assert.equal(foreign.status, 400);
    assert.equal(await prisma.donation.count({ where: { userId: donor.id } }), 0);
    const after = await prisma.impactProject.findUniqueOrThrow({ where: { id: project.id } });
    assert.equal(after.raised, project.raised);
  });
});

describe('M-7 / M-11: cancellation', () => {
  test('cancelling a booking paid by hand does not claim a refund and flags it for finance', async () => {
    const departureId = await arushaDeparture();
    const traveller = await api.register('manual-cancel');
    const applied = await api.request('POST', '/community/trips/apply', {
      token: traveller.token,
      body: { departureId, travellers: [{ fullName: 'Manual Payer' }], contactPhone: '+255 700 222 444' },
    });
    assert.equal(applied.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: applied.body.reference } });
    // A part payment verified by the team (below the deposit, so not yet confirmed).
    const payment = await prisma.payment.create({
      data: { bookingId: booking.id, method: 'MOBILE_MONEY', provider: 'manual', providerRef: 'QK-MANUAL-1', amount: 2000, currency: booking.currency, status: 'SUCCEEDED', simulated: false, settledAt: new Date() },
    });
    await prisma.booking.update({ where: { id: booking.id }, data: { amountPaid: 2000, paymentStatus: 'APPROVED' } });
    const seatsBefore = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departureId } })).seatsBooked;

    const cancelled = await api.request('POST', `/bookings/${booking.reference}/cancel`, { token: traveller.token, body: { reason: 'Plans changed' } });

    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.refunded, false, 'nobody is told money came back');
    assert.equal(cancelled.body.refundDue, true);
    assert.equal(cancelled.body.booking.status, 'CANCELLED');
    const paymentAfter = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    assert.equal(paymentAfter.status, 'SUCCEEDED', 'the manual payment stays on the books until finance returns it');
    assert.equal(paymentAfter.refundedAt, null);
    const seatsAfter = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departureId } })).seatsBooked;
    assert.equal(seatsAfter, seatsBefore - 1);
    const logged = await prisma.auditLog.findFirst({ where: { entityType: 'bookings', entityId: booking.id } });
    assert.ok(logged, 'the cancellation is audited');
  });

  test('a confirmed application cannot be cancelled through the checkout route', async () => {
    const departureId = await arushaDeparture();
    const traveller = await api.register('confirmed-app');
    const { ref, receiptId } = await applyAndSubmitReceipt(traveller.token, departureId);
    const approved = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } });
    assert.equal(approved.status, 200);
    const result = await api.request('POST', `/bookings/${ref}/cancel`, { token: traveller.token, body: {} });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'contact_team_to_cancel');
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal(booking.status, 'CONFIRMED');
  });

  test('another member cannot cancel my booking', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const traveller = await api.register('mine');
    const intruder = await api.register('intruder');
    const booked = await book(traveller.token, departure.id);
    assert.equal(booked.status, 201);
    const result = await api.request('POST', `/bookings/${booked.body.booking.reference}/cancel`, { token: intruder.token, body: {} });
    assert.equal(result.status, 403);
  });

  test('two parallel cancellations release the seat and refund once', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const traveller = await api.register('double-cancel');
    const booked = await book(traveller.token, departure.id);
    assert.equal(booked.status, 201);
    const seatsBefore = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;
    const ref = booked.body.booking.reference;

    const results = await Promise.all([
      api.request('POST', `/bookings/${ref}/cancel`, { token: traveller.token, body: {} }),
      api.request('POST', `/bookings/${ref}/cancel`, { token: traveller.token, body: {} }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const seatsAfter = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;
    assert.equal(seatsAfter, seatsBefore - 1, 'released exactly once');
    const again = await api.request('POST', `/bookings/${ref}/cancel`, { token: traveller.token, body: {} });
    assert.equal(again.status, 409);
  });

  test('releasing a booking keeps a closed departure closed and a declined booking releases nothing', async () => {
    const departure = await openDeparture('mikumi-adventure', 3);
    const traveller = await api.register('closed-dep');
    const booked = await book(traveller.token, departure.id);
    assert.equal(booked.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });

    await prisma.tripDate.update({ where: { id: departure.id }, data: { status: 'CLOSED' } });
    const seats = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;
    const first = await releaseBooking(booking.id, 'test');
    assert.equal(first.released, true);
    let dep = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(dep.status, 'CLOSED', 'a closed departure is not reopened');
    assert.equal(dep.seatsBooked, seats - 1);
    const second = await releaseBooking(booking.id, 'test again');
    assert.equal(second.released, false);
    dep = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(dep.seatsBooked, seats - 1, 'no double release');

    // A declined application has already given its seats back.
    await prisma.tripDate.update({ where: { id: departure.id }, data: { status: 'OPEN' } });
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'DECLINED' } });
    const declined = await releaseBooking(booking.id, 'declined');
    assert.equal(declined.released, false);
    dep = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(dep.seatsBooked, seats - 1);
  });

  test('a full departure is recomputed, not blindly reopened', async () => {
    const departure = await openDeparture('ruaha-wild-circuit', 2);
    const traveller = await api.register('full-dep');
    const booked = await book(traveller.token, departure.id);
    assert.equal(booked.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });
    await prisma.tripDate.update({ where: { id: departure.id }, data: { seatsBooked: departure.capacity, status: 'FULL' } });
    await releaseBooking(booking.id, 'test');
    const dep = await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } });
    assert.equal(dep.seatsBooked, departure.capacity - 1);
    assert.equal(dep.status, departureStatus(dep.seatsBooked, dep.capacity));
  });
});

describe('M-12 / L-9: receipt approval', () => {
  test('two approvals of one receipt at the same moment count the money once', async () => {
    const departureId = await arushaDeparture();
    const traveller = await api.register('double-approve');
    const { ref, receiptId } = await applyAndSubmitReceipt(traveller.token, departureId, 5000);

    const results = await Promise.all([
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
      api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } }),
    ]);
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 200).length, 1, `got ${statuses.join(', ')}`);
    assert.ok(statuses.filter((s) => s !== 200).every((s) => s === 409 || s === 422), `got ${statuses.join(', ')}`);

    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal(booking.amountPaid, 5000, 'paid once');
    assert.equal(booking.status, 'CONFIRMED');
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id } }), 1, 'one payment row');
    assert.equal(await prisma.financeTransaction.count({ where: { bookingId: booking.id } }), 1, 'one ledger line');

    const repeat = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } });
    assert.ok([409, 422].includes(repeat.status));
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { reference: ref } })).amountPaid, 5000);
  });

  test('staff cannot approve a receipt on their own booking', async () => {
    const departureId = await arushaDeparture();
    const { receiptId, ref } = await applyAndSubmitReceipt(owner, departureId, 5000);
    const result = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } });
    assert.equal(result.status, 403);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });
    assert.equal(booking.amountPaid, 0);
    assert.notEqual(booking.status, 'CONFIRMED');
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id } }), 0);
    // Tidy up: withdraw so later tests keep their seats.
    await api.request('POST', `/community/applications/${ref}/withdraw`, { token: owner });
  });

  test('a member cannot approve their own receipt', async () => {
    const departureId = await arushaDeparture();
    const traveller = await api.register('self-approve');
    const { receiptId } = await applyAndSubmitReceipt(traveller.token, departureId, 5000);
    const result = await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: traveller.token, body: { action: 'approve', amount: 900000 } });
    assert.ok([401, 403].includes(result.status));
    const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receiptId } });
    assert.equal(receipt.status, 'SUBMITTED');
  });
});

describe('L-6: legacy admin refund', () => {
  test('a manual payment cannot be "refunded" through the gateway', async () => {
    const departureId = await arushaDeparture();
    const traveller = await api.register('legacy-manual');
    const { ref, receiptId } = await applyAndSubmitReceipt(traveller.token, departureId, 5000);
    assert.equal((await api.request('POST', `/cc/receipts/${receiptId}/decision`, { token: owner, body: { action: 'approve', amount: 5000 } })).status, 200);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: ref } });

    const result = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'test' } });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'manual_refund_required');
    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
    assert.equal(payment.status, 'SUCCEEDED');
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status, 'CONFIRMED');
  });

  test('two parallel refunds of one payment: one succeeds, it is audited, the seat is released once', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const traveller = await api.register('legacy-race');
    const booked = await book(traveller.token, departure.id);
    assert.equal(booked.status, 201);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });
    const seatsBefore = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;

    const results = await Promise.all([
      api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'race' } }),
      api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: owner, body: { reason: 'race' } }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.equal(statuses[0], 200, `got ${statuses.join(', ')}`);
    assert.ok([409, 422].includes(statuses[1]!), `got ${statuses.join(', ')}`);
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id, status: 'REFUNDED' } }), 1);
    const seatsAfter = (await prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id } })).seatsBooked;
    assert.equal(seatsAfter, seatsBefore - 1);
    const logs = await prisma.auditLog.count({ where: { entityType: 'bookings', entityId: booking.id, action: 'payment' } });
    assert.equal(logs, 1, 'exactly one audited refund');
  });

  test('a non-admin cannot use the legacy refund', async () => {
    const departure = await openDeparture('mikumi-adventure');
    const traveller = await api.register('legacy-member');
    const booked = await book(traveller.token, departure.id);
    const booking = await prisma.booking.findUniqueOrThrow({ where: { reference: booked.body.booking.reference } });
    const result = await api.request('POST', `/admin/bookings/${booking.id}/refund`, { token: traveller.token, body: {} });
    assert.equal(result.status, 403);
    assert.equal(await prisma.payment.count({ where: { bookingId: booking.id, status: 'REFUNDED' } }), 0);
  });
});

describe('M-13: paid event ticket holds', () => {
  test('one unpaid hold per person per event', async () => {
    const host = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
    const slug = `hold-test-${Date.now().toString(36)}`;
    const event = await prisma.event.create({
      data: { slug, title: 'Hold test', description: 'Paid tickets', startsAt: new Date(Date.now() + 7 * 86_400_000), status: 'PUBLISHED', managerId: host.id, registrationMode: 'ENHAKKORE' },
    });
    const ticket = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'Paid', price: 20000, currency: 'TZS', active: true, capacity: 50 } });
    const member = await api.register('holder');
    const body = { ticketId: ticket.id, quantity: 2, name: 'Holder Person', phone: '+255712000111' };
    const first = await api.request('POST', `/community/events/${slug}/register`, { token: member.token, body });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await api.request('POST', `/community/events/${slug}/register`, { token: member.token, body });
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'pending_hold');
    // Paid tickets need an account now (M-13 round 2), so a guest is stopped even earlier.
    const guestSamePhone = await api.request('POST', `/community/events/${slug}/register`, { body });
    assert.equal(guestSamePhone.status, 401, 'a guest cannot hold paid tickets');
    const other = await api.register('holder-other');
    const otherSamePhone = await api.request('POST', `/community/events/${slug}/register`, { token: other.token, body });
    assert.equal(otherSamePhone.status, 409, 'a second account cannot stack holds on the same phone');
    const sold = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } });
    assert.equal(sold.sold, 2);
  });
});
