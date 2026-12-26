import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, openDeparture, prisma, startApi, type Api } from './helpers';

/**
 * Owner decision 2B: money, hosting and voting need a confirmed email; browsing,
 * ordinary chat and account deletion do not. Each gated action is refused with
 * 403 email_unconfirmed before anything is written, and goes through the gate
 * once the same account confirms its address.
 */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36);

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

type Call = { name: string; method: 'POST' | 'PATCH'; path: string; body: Record<string, unknown> };

async function paidEvent() {
  const slug = `gate-evt-${stamp}-${Math.random().toString(36).slice(2, 7)}`;
  const event = await prisma.event.create({
    data: {
      slug, title: `Gate event ${slug}`, description: 'Gate check', startsAt: new Date(Date.now() + 9 * 86_400_000), status: 'PUBLISHED', registrationMode: 'ENHAKKORE', capacity: 20,
      tickets: { create: [{ name: 'Paid', price: 1000, currency: 'TZS', active: true, capacity: 20 }, { name: 'Free', price: 0, currency: 'TZS', active: true, capacity: 20 }] },
    },
    include: { tickets: true },
  });
  return { slug, paid: event.tickets.find((t) => t.price > 0)!.id, free: event.tickets.find((t) => t.price === 0)!.id };
}

async function votingCampaign() {
  const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const r = await api.request('POST', '/cc/voting', {
    token: admin,
    body: { title: `Gate Award ${stamp} ${Math.random().toString(36).slice(2, 6)}`, description: 'Vote for the community that did the most this year.', rules: 'One vote per account.', organiserName: 'Enhakkore Awards Committee', category: 'Awards', opensAt: hours(-1), closesAt: hours(48), voteRule: 'ONE_PER_ACCOUNT', resultsVisibility: 'AFTER_VERIFICATION' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = await api.request('POST', `/cc/voting/${r.body.id}/candidates`, { token: admin, body: { number: '1', name: `Gate Runners ${stamp}` } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const c2 = await api.request('POST', `/cc/voting/${r.body.id}/candidates`, { token: admin, body: { number: '2', name: 'Gate Cyclists' } });
  assert.equal(c2.status, 201, JSON.stringify(c2.body));
  const p = await api.request('POST', `/cc/voting/${r.body.id}/status`, { token: admin, body: { action: 'publish' } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  return { slug: r.body.slug as string, candidateId: c.body.id as string };
}

async function placeId() {
  return (await prisma.place.findFirstOrThrow({ where: { status: 'PUBLISHED' }, select: { id: true } })).id;
}

describe('email confirmation gates (owner decision 2B)', () => {
  test('every money, hosting and voting action is refused until the email is confirmed, and nothing is written', async () => {
    const m = await api.register('gate', { confirmed: false });
    const departure = await openDeparture('arusha-escape', 2);
    const event = await paidEvent();
    const vote = await votingCampaign();
    const place = await placeId();

    const calls: Call[] = [
      { name: 'trip application', method: 'POST', path: '/community/trips/apply', body: { departureId: departure.id, travellers: [{ fullName: 'Gate Traveller' }], contactPhone: '+255 700 111 333' } },
      { name: 'trip booking', method: 'POST', path: '/bookings', body: { tripDateId: departure.id, travellers: 1, travellerDetails: [{ fullName: 'Gate Traveller' }], paymentMethod: 'MOBILE_MONEY' } },
      { name: 'receipt upload', method: 'POST', path: '/community/applications/NO-SUCH-REF/receipts', body: { amount: 1000, currency: 'TZS', transactionRef: 'ABC123' } },
      { name: 'mobile-money payment', method: 'POST', path: '/community/applications/NO-SUCH-REF/mobile-money', body: { provider: 'M-Pesa', phone: '+255700111333', amount: 1000 } },
      { name: 'paid event ticket', method: 'POST', path: `/community/events/${event.slug}/register`, body: { ticketId: event.paid, quantity: 1, name: 'Gate Buyer', phone: '+255700222444' } },
      { name: 'room reservation', method: 'POST', path: '/community/enquiries', body: { type: 'ROOM', name: 'Gate Guest', phone: '+255700123456', message: 'Two nights please', subjectType: 'PLACE', subjectId: place, startDate: '2027-02-01', endDate: '2027-02-03', people: 2 } },
      { name: 'organiser application', method: 'POST', path: '/community/organiser-application', body: {} },
      { name: 'publish from the hosting builder', method: 'POST', path: '/host/builder/publish', body: {} },
      { name: 'tournament creation', method: 'POST', path: '/gaming/tournaments', body: {} },
      { name: 'esports organiser application', method: 'POST', path: '/gaming/esports-organisers', body: {} },
      { name: 'vote', method: 'POST', path: `/voting/${vote.slug}/vote`, body: { candidateId: vote.candidateId } },
    ];

    const before = {
      bookings: await prisma.booking.count({ where: { userId: m.id } }),
      enquiries: await prisma.enquiry.count({ where: { userId: m.id } }),
      votes: await prisma.vote.count({ where: { userId: m.id } }),
    };
    for (const call of calls) {
      const r = await api.request(call.method, call.path, { token: m.token, body: call.body });
      assert.equal(r.status, 403, `${call.name}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error?.code, 'email_unconfirmed', `${call.name}: ${JSON.stringify(r.body)}`);
    }
    assert.deepEqual(
      {
        bookings: await prisma.booking.count({ where: { userId: m.id } }),
        enquiries: await prisma.enquiry.count({ where: { userId: m.id } }),
        votes: await prisma.vote.count({ where: { userId: m.id } }),
      },
      before,
      'a refused action writes nothing',
    );

    // Confirmed: the very same requests pass the gate (other rules may still apply to the empty bodies).
    await prisma.user.update({ where: { id: m.id }, data: { emailVerifiedAt: new Date() } });
    for (const call of calls) {
      const r = await api.request(call.method, call.path, { token: m.token, body: call.body });
      assert.notEqual(r.body.error?.code, 'email_unconfirmed', `${call.name} still gated after confirming`);
    }
    const voted = await api.request('POST', `/voting/${vote.slug}/vote`, { token: m.token, body: { candidateId: vote.candidateId } });
    assert.notEqual(voted.body.error?.code, 'email_unconfirmed');
    assert.equal(await prisma.vote.count({ where: { userId: m.id } }), 1, 'the vote counted once after confirming');
  });

  test('an organiser submitting a trip for publication must confirm; saving a draft does not need it', async () => {
    const organizer = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer }, include: { organizer: true } });
    const saved = organizer.emailVerifiedAt;
    await prisma.user.update({ where: { id: organizer.id }, data: { emailVerifiedAt: null } });
    try {
      const token = await api.login(ACCOUNTS.organizer);
      const trip = await prisma.trip.findFirstOrThrow({ where: { organizerId: organizer.organizer!.id, status: { not: 'ARCHIVED' } } });
      const submit = await api.request('PATCH', `/organizers/me/trips/${trip.id}`, { token, body: { submit: true } });
      assert.equal(submit.status, 403, JSON.stringify(submit.body));
      assert.equal(submit.body.error?.code, 'email_unconfirmed');
      const departure = await api.request('POST', `/organizers/me/trips/${trip.id}/departures`, { token, body: {} });
      assert.equal(departure.body.error?.code, 'email_unconfirmed');
      assert.equal((await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).status, trip.status, 'the refused submit changed nothing');
      // A plain save is not gated. (Saving a published trip sends it back to review, so its status is put back afterwards.)
      const draft = await api.request('PATCH', `/organizers/me/trips/${trip.id}`, { token, body: {} });
      assert.equal(draft.status, 200, JSON.stringify(draft.body));
      await prisma.trip.update({ where: { id: trip.id }, data: { status: trip.status } });
    } finally {
      await prisma.user.update({ where: { id: organizer.id }, data: { emailVerifiedAt: saved } });
    }
  });

  test('browsing, free tickets, ordinary chat, sending a code and deleting the account stay open without confirmation', async () => {
    const m = await api.register('gate-open', { confirmed: false });
    const friend = await api.register('gate-friend', { confirmed: false });

    assert.equal((await api.request('GET', '/public/trips', { token: m.token })).status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 200);

    const event = await paidEvent();
    const free = await api.request('POST', `/community/events/${event.slug}/register`, { token: m.token, body: { ticketId: event.free, quantity: 1, name: 'Free Goer', phone: '+255700222555' } });
    assert.notEqual(free.body.error?.code, 'email_unconfirmed', JSON.stringify(free.body));
    assert.ok(free.status < 400, JSON.stringify(free.body));

    const chat = await api.request('POST', '/messages/start', { token: m.token, body: { userId: friend.id } });
    assert.notEqual(chat.body.error?.code, 'email_unconfirmed', JSON.stringify(chat.body));

    // Sign-up has already emailed a code, so an immediate resend meets the 60-second wait, never the gate.
    const send = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.ok(send.status === 200 || send.body.error?.code === 'verify_cooldown', JSON.stringify(send.body));

    const gone = await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'TestPass-123', confirm: 'DELETE' } });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
  });
});
