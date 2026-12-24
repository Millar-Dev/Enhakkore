/**
 * Repair 4 Part C, A-16: default roles do what their descriptions say.
 * Customer Support is read-only for bookings and money (decision 3); Travel
 * and Finance still confirm trip payments (decision 4); ticket payments stay
 * with event staff (Task 2). Checked through the API, not through buttons.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_ROLES } from '@enhakkore/shared';
import { prisma } from './helpers';
import { openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';

let d: Desk;
let cs: Staff;
before(async () => {
  d = await openAccessDesk();
  cs = await d.withRole('cs', roleNamed('Customer Support').permissions);
});
after(async () => { await d.api.close(); });

/** An application with a receipt waiting to be checked, sent by the traveller. */
async function waitingReceipt() {
  const { member, booking } = await d.paidBooking({ price: 1_000_000, paid: 1_000 });
  const sent = await d.api.request('POST', `/community/applications/${booking.reference}/receipts`, {
    token: member.token,
    body: { amount: 5_000, methodName: 'M-Pesa', transactionRef: `RC${uniq()}`.toUpperCase(), payerPhone: '0712345678', acceptedTerms: true, country: 'Tanzania' },
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const receipt = await prisma.paymentReceipt.findUniqueOrThrow({ where: { reference: sent.body.reference } });
  return { booking, receipt };
}
const tripPayment = (who: Staff, bookingId: string) =>
  d.call('POST', `/cc/applications/${bookingId}/payments`, who, { amount: 1, currency: 'TZS', method: 'MOBILE_MONEY', reference: `RR${uniq()}`.toUpperCase() });

describe('Customer Support is read-only for bookings and money', () => {
  test('every booking or money change is refused, and nothing changes', async () => {
    const { booking, receipt } = await waitingReceipt();
    const before = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    const traveller = await prisma.bookingTraveller.findFirstOrThrow({ where: { bookingId: booking.id } });

    const refused = {
      'start checking a receipt': await d.call('POST', `/cc/receipts/${receipt.id}/decision`, cs, { action: 'verify' }),
      'approve a receipt': await d.call('POST', `/cc/receipts/${receipt.id}/decision`, cs, { action: 'approve', amount: 5_000, currency: 'TZS', method: 'MOBILE_MONEY' }),
      'reject a receipt': await d.call('POST', `/cc/receipts/${receipt.id}/decision`, cs, { action: 'reject', reason: 'Sample reason' }),
      'record a trip payment': await tripPayment(cs, booking.id),
      'cancel an application': await d.call('POST', `/cc/applications/${booking.id}/decision`, cs, { action: 'cancel', reason: 'Sample reason' }),
      'decline an application': await d.call('POST', `/cc/applications/${booking.id}/decision`, cs, { action: 'decline', reason: 'Sample reason' }),
      'remove a traveller': await d.call('POST', `/cc/applications/${booking.id}/travellers/${traveller.id}/remove`, cs, { reason: 'Sample reason' }),
      'record a refund': await d.call('POST', `/cc/applications/${booking.id}/refund`, cs, { amount: 1, currency: 'TZS', method: 'MOBILE_MONEY', reason: 'Sample reason' }),
      'upload a receipt file': await d.call('POST', '/uploads/ticket', cs, { kind: 'RECEIPT', contentType: 'image/jpeg', bytes: 1000 }),
    };
    for (const [what, answer] of Object.entries(refused)) assert.equal(answer.status, 403, `${what}: ${JSON.stringify(answer.body)}`);

    const afterwards = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    assert.equal(afterwards.status, before.status);
    assert.equal(afterwards.amountPaid, before.amountPaid);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'SUBMITTED');
    assert.equal(await prisma.bookingTraveller.count({ where: { bookingId: booking.id } }), 1);
  });

  test('it still reads bookings, receipts, registrations and members, and works enquiries', async () => {
    const { booking } = await waitingReceipt();
    for (const path of ['/cc/receipts', '/cc/applications', `/cc/applications/${booking.id}`, '/cc/registrations', '/cc/people/members', '/cc/enquiries']) {
      const answer = await d.call('GET', path, cs);
      assert.equal(answer.status, 200, `${path}: ${JSON.stringify(answer.body).slice(0, 200)}`);
    }
  });

  test('its description says read-only, and Finance names who records ticket payments', () => {
    assert.match(DEFAULT_ROLES.find((r) => r.name === 'Customer Support')!.description, /read-only/);
    assert.match(DEFAULT_ROLES.find((r) => r.name === 'Finance Manager')!.description, /Ticket payments are recorded by Events staff/);
    assert.doesNotMatch(DEFAULT_ROLES.find((r) => r.name === 'Finance Manager')!.description, /payment verification/);
  });
});

test('Travel Manager and Finance Manager still confirm trip payments (decision 4)', async () => {
  for (const name of ['Travel Manager', 'Finance Manager']) {
    const who = await d.withRole(`d4-${name.split(' ')[0]!.toLowerCase()}`, roleNamed(name).permissions);
    const { receipt } = await waitingReceipt();
    const answer = await d.call('POST', `/cc/receipts/${receipt.id}/decision`, who, { action: 'approve', amount: 5_000, currency: 'TZS', method: 'MOBILE_MONEY' });
    assert.equal(answer.status, 200, `${name}: ${JSON.stringify(answer.body)}`);
    assert.equal((await prisma.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).status, 'APPROVED');
  }
});

/**
 * The written list: who may change trip bookings (record a trip payment) and
 * who may record a ticket payment on someone else's event. Every default role
 * is checked; a new default role must be added here on purpose.
 */
const MAY: Record<string, { tripPayments: boolean; ticketPayments: boolean }> = {
  'Super Administrator': { tripPayments: true, ticketPayments: true },
  'General Admin': { tripPayments: true, ticketPayments: true },
  Moderator: { tripPayments: false, ticketPayments: false },
  'Finance Manager': { tripPayments: true, ticketPayments: false },
  'Travel Manager': { tripPayments: true, ticketPayments: false },
  'Events Manager': { tripPayments: false, ticketPayments: true },
  'Explore Manager': { tripPayments: false, ticketPayments: false },
  'Explore Editor': { tripPayments: false, ticketPayments: false },
  'Experiences Manager': { tripPayments: false, ticketPayments: true },
  'Gaming Manager': { tripPayments: false, ticketPayments: false },
  'Content Manager': { tripPayments: false, ticketPayments: false },
  'Community Manager': { tripPayments: false, ticketPayments: false },
  'Impact Manager': { tripPayments: false, ticketPayments: false },
  'Customer Support': { tripPayments: false, ticketPayments: false },
  'Predictions Manager': { tripPayments: false, ticketPayments: false },
  'Business Partner': { tripPayments: false, ticketPayments: false },
  'Property Manager': { tripPayments: false, ticketPayments: false },
};

describe('every default role against the written list', () => {
  test('the list covers exactly the default roles', () => {
    assert.deepEqual(Object.keys(MAY).sort(), DEFAULT_ROLES.map((r) => r.name).sort());
  });

  for (const role of DEFAULT_ROLES) {
    test(`${role.name}`, async () => {
      const who = await d.withRole(`m-${uniq()}`, role.permissions, role.scope === 'OWN' ? 'OWN' : 'ALL');
      const { booking } = await d.paidBooking({ price: 1_000_000, paid: 1_000 });
      const trip = await tripPayment(who, booking.id);
      assert.equal(trip.status === 200, MAY[role.name]!.tripPayments, `trip payment: ${trip.status} ${JSON.stringify(trip.body).slice(0, 160)}`);

      const host = await d.withRole(`h-${uniq()}`, roleNamed('Business Partner').permissions, 'OWN');
      const theirs = await d.business(host, `M${uniq()}`);
      const ticket = await d.call('POST', `/cc/registrations/${theirs.ticket.id}/payments`, who, { amount: 1, method: 'CASH', reference: `RT${uniq()}`.toUpperCase(), note: 'Paid in cash at the sample office desk' });
      assert.equal(ticket.status === 200, MAY[role.name]!.ticketPayments, `ticket payment: ${ticket.status} ${JSON.stringify(ticket.body).slice(0, 160)}`);
    });
  }
});
