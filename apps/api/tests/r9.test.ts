import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { sessionDates } from '../src/routes/host';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R9: Account Centre booking pages and the request workflow, Host & Organise,
 * Discover, Nia for visitors, notification filters and admin announcements.
 */

let api: Api;
let owner: string;
const stamp = Date.now().toString(36).slice(-5);
let counter = 0;

async function member(prefix: string) {
  counter += 1;
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username: `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20) },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { token: result.body.token as string, id: result.body.user.id as string };
}

const future = (days: number, hour = 6) => {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setUTCHours(hour, 30, 0, 0);
  return d;
};

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await api.close();
});

describe('Account Centre: booking requests → reservations', () => {
  test('a reservation request is Pending, then Accepted once; it moves to Processed and into My Reservations', async () => {
    const asha = await member('resv');
    const other = await member('nosy');
    const sent = await api.request('POST', '/community/enquiries', {
      token: asha.token,
      body: { type: 'TABLE', subjectTitle: 'Test Restaurant', name: 'Asha', phone: '+255 700 000 010', startDate: '2027-02-10', people: 4, message: 'Table for four by the window.', details: { time: '19:00' } },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const enquiry = await prisma.enquiry.findFirstOrThrow({ where: { userId: asha.id } });

    let requests = await api.request('GET', '/account/requests', { token: asha.token });
    const pending = requests.body.items.find((i: { reference: string }) => i.reference === enquiry.reference);
    assert.equal(pending.state, 'PENDING');
    assert.equal(requests.body.counts.pending >= 1, true);
    const reservations = await api.request('GET', '/account/reservations', { token: asha.token });
    assert.equal(reservations.body.items[0].state, 'PENDING');

    // Others never see it.
    const nosy = await api.request('GET', '/account/requests', { token: other.token });
    assert.equal(nosy.body.items.length, 0);

    // Two team members decide at the same moment: exactly one wins.
    const [a, b] = await Promise.all([
      api.request('POST', `/cc/enquiries/${enquiry.id}/decision`, { token: owner, body: { action: 'accept' } }),
      api.request('POST', `/cc/enquiries/${enquiry.id}/decision`, { token: owner, body: { action: 'decline', reason: 'Fully booked' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const winner = a.status === 200 ? 'ACCEPTED' : 'DECLINED';

    requests = await api.request('GET', '/account/requests', { token: asha.token });
    const processed = requests.body.items.find((i: { reference: string }) => i.reference === enquiry.reference);
    assert.equal(processed.state, winner);
    assert.ok(processed.decidedAt, 'the decision time is recorded');
    const after = await api.request('GET', '/account/reservations', { token: asha.token });
    assert.equal(after.body.items[0].state, winner === 'ACCEPTED' ? 'CONFIRMED' : 'DECLINED');
    const note = await prisma.notification.findFirst({ where: { userId: asha.id, dedupeKey: `enquiry-decision:${enquiry.id}` } });
    assert.ok(note, 'the member is notified once');
    const log = await prisma.auditLog.findFirst({ where: { entityType: 'enquiries', entityId: enquiry.id, action: 'status' } });
    assert.ok(log, 'the decision is in the audit trail');
  });
});

describe('Account Centre: trip request → My Trips → My Trip Payments', () => {
  test('an application is a pending request; once approved it is a trip with a payment to complete; a verified payment shows as paid', async () => {
    const page = await api.request('GET', '/public/trips/arusha-escape');
    const departure = page.body.departures.find((item: { bookable: boolean }) => item.bookable);
    assert.ok(departure, 'there is an open departure');
    const traveller = await member('trip');
    const applied = await api.request('POST', '/community/trips/apply', { token: traveller.token, body: { departureId: departure.id, travellers: [{ fullName: 'Trip Person' }], contactPhone: '+255 700 222 333' } });
    assert.equal(applied.status, 201, JSON.stringify(applied.body));
    const booking = await prisma.booking.findFirstOrThrow({ where: { userId: traveller.id } });

    let requests = await api.request('GET', '/account/requests', { token: traveller.token });
    assert.equal(requests.body.items.find((i: { id: string }) => i.id === `B:${booking.id}`).state, 'PENDING');
    let trips = await api.request('GET', '/account/trips', { token: traveller.token });
    assert.equal(trips.body.items.length, 0, 'a request waiting for a decision is not a trip yet');

    const [first, second] = await Promise.all([
      api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action: 'approve' } }),
      api.request('POST', `/cc/applications/${booking.id}/decision`, { token: owner, body: { action: 'approve' } }),
    ]);
    assert.equal([first.status, second.status].filter((s) => s === 200).length, 1, 'exactly one approval wins');

    requests = await api.request('GET', '/account/requests', { token: traveller.token });
    const decided = requests.body.items.find((i: { id: string }) => i.id === `B:${booking.id}`);
    assert.equal(decided.state, 'ACCEPTED');
    assert.equal(decided.result.href, '/account/trips');
    trips = await api.request('GET', '/account/trips', { token: traveller.token });
    assert.equal(trips.body.items.length, 1);
    assert.equal(trips.body.items[0].reference, booking.reference, 'the same booking, not a copy');
    assert.equal(await prisma.booking.count({ where: { userId: traveller.id } }), 1, 'no duplicate booking was created');

    let payments = await api.request('GET', '/account/payments', { token: traveller.token });
    assert.equal(payments.body.due.length, 1);
    assert.equal(payments.body.paid.length, 0);
    const recorded = await api.request('POST', `/cc/applications/${booking.id}/payments`, { token: owner, body: { amount: 1000, method: 'MOBILE_MONEY', reference: `MP-${stamp}`, confirmWhenPaid: false } });
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
    payments = await api.request('GET', '/account/payments', { token: traveller.token });
    assert.equal(payments.body.paid.length, 1);
    assert.equal(payments.body.paid[0].transactionRef, `MP-${stamp}`);
    assert.equal(payments.body.paid[0].bookingReference, booking.reference);
  });
});

describe('Host & Organise', () => {
  test('recurring schedules: weekly on chosen days, fortnightly, monthly and custom dates', () => {
    const start = '2027-03-06T03:30:00.000Z'; // a Saturday, 06:30 in Dar es Salaam
    const weekly = sessionDates({ startsAt: start, timeZone: 'Africa/Dar_es_Salaam', repeatEvery: 'WEEKLY', repeatDays: [6], repeatUntil: '2027-03-31T00:00:00.000Z' });
    assert.deepEqual(weekly.map((d) => d.toISOString().slice(0, 10)), ['2027-03-06', '2027-03-13', '2027-03-20', '2027-03-27']);
    const fortnight = sessionDates({ startsAt: start, timeZone: 'Africa/Dar_es_Salaam', repeatEvery: 'FORTNIGHTLY', repeatDays: [6], repeatUntil: '2027-04-10T00:00:00.000Z' });
    assert.deepEqual(fortnight.map((d) => d.toISOString().slice(0, 10)), ['2027-03-06', '2027-03-20', '2027-04-03']);
    const monthly = sessionDates({ startsAt: start, timeZone: 'Africa/Dar_es_Salaam', repeatEvery: 'MONTHLY', repeatUntil: '2027-06-30T00:00:00.000Z' });
    assert.equal(monthly.length, 4);
    assert.ok(weekly.every((d) => d.getUTCHours() === 3 && d.getUTCMinutes() === 30), 'same local time each week');
  });

  test('create → publish → Discover → register → change one date → pause → export', async () => {
    const host = await member('host');
    const runner = await member('runner');
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY', status: 'PUBLISHED' } });
    const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    const dar = await prisma.city.findFirst({ where: { countryId: tz.id, name: 'Dar es Salaam' } });
    const body = {
      title: `Saturday Beach Jog ${stamp}`, description: 'A community jog along the beach for all fitness levels. Meet by the entrance.',
      categoryId: category.id, countryId: tz.id, cityId: dar?.id ?? '', meetingPoint: 'Coco Beach main entrance', mode: 'IN_PERSON',
      scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [6], startsAt: future(2).toISOString(), repeatUntil: future(40).toISOString(),
      durationMinutes: 90, capacity: 40, organiserPhone: '+255 700 333 444', acceptedRules: true,
    };
    const draft = await api.request('POST', '/host/activities', { token: host.token, body: { ...body, publish: false } });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    assert.equal(draft.body.status, 'DRAFT');
    assert.ok(draft.body.sessions >= 4, 'one session per Saturday');

    const notInDiscover = await api.request('GET', `/public/discover?q=${encodeURIComponent('beach jog')}&anywhere=1`);
    assert.ok(!notInDiscover.body.results.some((c: { id: string }) => c.id === draft.body.id), 'drafts are not public');

    const published = await api.request('POST', `/host/activities/${draft.body.id}/status`, { token: host.token, body: { action: 'publish' } });
    assert.equal(published.status, 200);
    assert.equal(published.body.status, 'PUBLISHED');
    const found = await api.request('GET', `/public/discover?q=${encodeURIComponent('jogging')}&anywhere=1`);
    const card = found.body.results.find((c: { id: string }) => c.id === draft.body.id);
    assert.ok(card, 'synonyms find it: jogging → jog');
    assert.equal(card.type, 'activity');
    assert.equal(card.spotsLeft, 40);

    // Someone else cannot manage it.
    const stranger = await api.request('POST', `/host/activities/${draft.body.id}/status`, { token: runner.token, body: { action: 'pause' } });
    assert.equal(stranger.status, 404);

    const detail = await api.request('GET', `/host/activities/${draft.body.id}`, { token: host.token });
    const [first, second] = detail.body.sessions;
    for (const session of [first, second]) {
      const reg = await api.request('POST', `/community/sessions/${session.id}/register`, { token: runner.token });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
    }
    const activityLog = await prisma.memberActivity.findFirst({ where: { userId: runner.id, action: 'ACTIVITY_REGISTERED' } });
    assert.ok(activityLog, 'registering is in the Activity Centre');
    assert.equal(await prisma.communityMember.count({ where: { userId: runner.id } }), 0, 'registering never joins a community');

    const cancelled = await api.request('PATCH', `/host/activities/${draft.body.id}/sessions/${first.id}`, { token: host.token, body: { cancel: true, notice: 'Storm warning' } });
    assert.equal(cancelled.status, 200);
    const sessions = await prisma.activitySession.findMany({ where: { activityId: draft.body.id }, orderBy: { startsAt: 'asc' } });
    assert.equal(sessions[0]!.status, 'CANCELLED');
    assert.equal(sessions[1]!.status, 'SCHEDULED', 'cancelling one date leaves the programme running');
    const told = await prisma.notification.findFirst({ where: { userId: runner.id, type: 'EVENT_CHANGE', body: 'Storm warning' } });
    assert.ok(told, 'people registered for that date are told');

    const announce = await api.request('POST', `/host/activities/${draft.body.id}/announce`, { token: host.token, body: { message: 'Bring water!' } });
    assert.equal(announce.body.sentTo, 1);

    const attended = await api.request('POST', `/host/activities/${draft.body.id}/attendance`, { token: host.token, body: { registrationId: detail.body.sessions[1].registered?.[0]?.id ?? (await prisma.sessionRegistration.findFirstOrThrow({ where: { sessionId: second.id } })).id } });
    assert.equal(attended.status, 200);
    const again = await api.request('POST', `/host/activities/${draft.body.id}/attendance`, { token: host.token, body: { registrationId: (await prisma.sessionRegistration.findFirstOrThrow({ where: { sessionId: second.id } })).id } });
    assert.equal(again.status, 409, 'no double check-in');

    const paused = await api.request('POST', `/host/activities/${draft.body.id}/status`, { token: host.token, body: { action: 'pause', reason: 'Back next month' } });
    assert.equal(paused.body.status, 'PAUSED');
    const blocked = await api.request('POST', `/community/sessions/${sessions[2]!.id}/register`, { token: runner.token });
    assert.equal(blocked.status, 409, 'paused activities take no registrations');
    const resumed = await api.request('POST', `/host/activities/${draft.body.id}/status`, { token: host.token, body: { action: 'resume' } });
    assert.equal(resumed.body.status, 'PUBLISHED');

    const csv = await fetch(`${api.base}/host/activities/${draft.body.id}/export`, { headers: { Authorization: `Bearer ${host.token}` } });
    const text = await csv.text();
    assert.match(text, /runner Person/i);
    assert.doesNotMatch(text, /@test\.local/, 'no emails in the export');

    const overview = await api.request('GET', '/host/overview', { token: host.token });
    assert.equal(overview.body.activities[0].id, draft.body.id);
  });

  test('paid or large activities are checked by the team before going live', async () => {
    const host = await member('bighost');
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY', status: 'PUBLISHED' } });
    const tz = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    const created = await api.request('POST', '/host/activities', {
      token: host.token,
      body: { title: `Big Festival Run ${stamp}`, description: 'A large charity run through the city for everyone.', categoryId: category.id, countryId: tz.id, meetingPoint: 'Uhuru Stadium gate', scheduleType: 'ONE_TIME', startsAt: future(10).toISOString(), capacity: 500, organiserPhone: '+255 700 555 666', publish: true, acceptedRules: true },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'PENDING_REVIEW');
  });
});

describe('Discover', () => {
  test('sections for a visitor, search across types with filters, and no fabricated figures', async () => {
    const landing = await api.request('GET', '/public/discover');
    assert.equal(landing.status, 200);
    assert.equal(landing.body.mode, 'sections');
    for (const key of ['happeningNear', 'recommended', 'trips', 'popular', 'exploreMore', 'beyond']) assert.ok(Array.isArray(landing.body.sections[key]), key);
    const trips = await api.request('GET', '/public/discover?type=trips&anywhere=1');
    assert.ok(trips.body.results.every((c: { type: string }) => c.type === 'trip'));
    const online = await api.request('GET', '/public/discover?mode=online&anywhere=1');
    assert.ok(online.body.results.every((c: { online: boolean; type: string }) => c.online || c.type === 'tournament' || c.type === 'study' || c.type === 'community' || c.type === 'group'));
    const free = await api.request('GET', '/public/discover?price=free&anywhere=1');
    assert.ok(free.body.results.every((c: { type: string; price: unknown }) => c.type !== 'trip' && c.price === null));
    const places = await api.request('GET', '/public/discover?type=places&anywhere=1');
    for (const card of places.body.results) {
      if (card.rating) assert.ok(card.rating.count > 0, 'a rating only comes with real published reviews');
    }
  });
});

describe('Nia for visitors and members', () => {
  test('a visitor can ask Nia; greetings get an introduction; own bookings need sign-in', async () => {
    const hello = await api.request('POST', '/nia/ask', { body: { message: 'Hello' } });
    assert.equal(hello.status, 200, JSON.stringify(hello.body));
    assert.match(hello.body.reply, /Nia/);
    const search = await api.request('POST', '/nia/ask', { body: { message: 'find jogging groups please' } });
    assert.equal(search.status, 200);
    assert.equal(search.body.conversationId, null, 'nothing is stored for visitors');
    const mine = await api.request('POST', '/nia/ask', { body: { message: 'where are my bookings?' } });
    assert.match(mine.body.reply, /Sign in/);
    const m = await member('niauser');
    const signed = await api.request('POST', '/nia/ask', { token: m.token, body: { message: 'what is the status of my trips?' } });
    assert.match(signed.body.reply, /no accepted trips|Trips:/);
  });
});

describe('Notifications and announcements', () => {
  test('topic filters, delete, and a team announcement that can be withdrawn', async () => {
    const m = await member('notes');
    const sent = await api.request('POST', '/cc/announcements', { token: owner, body: { title: `Impact week ${stamp}`, body: 'Join our beach clean-up this Saturday.', link: '/impact', type: 'IMPACT_UPDATE', audience: { kind: 'ALL' } } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.ok(sent.body.recipients >= 1);
    const impact = await api.request('GET', '/me/notifications?topic=impact', { token: m.token });
    const item = impact.body.items.find((n: { title: string }) => n.title === `Impact week ${stamp}`);
    assert.ok(item, 'it appears under Impact & Announcements');
    const gaming = await api.request('GET', '/me/notifications?topic=gaming', { token: m.token });
    assert.ok(!gaming.body.items.some((n: { id: string }) => n.id === item.id), 'and not under Gaming');
    const list = await api.request('GET', '/cc/announcements', { token: owner });
    const row = list.body.items.find((r: { id: string }) => r.id === sent.body.id);
    assert.ok(row.inApp >= 1);

    await api.request('POST', '/me/notifications/archive', { token: m.token, body: { ids: [item.id] } });
    const removed = await api.request('POST', '/me/notifications/delete', { token: m.token, body: { ids: [item.id] } });
    assert.equal(removed.body.removed, 1);

    const withdraw = await api.request('POST', `/cc/announcements/${sent.body.id}/withdraw`, { token: owner });
    assert.equal(withdraw.status, 200);
    assert.equal(await prisma.notification.count({ where: { dedupeKey: { startsWith: `announcement:${sent.body.id}:` } } }), 0);
  });
});
