import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** Universal Hosting Builder: one form, one record in the right table, permissions on the server. */
let api: Api;
const stamp = Date.now().toString(36);
let countryId = '';
let cityId = '';

before(async () => {
  api = await startApi();
  const country = await prisma.country.findFirstOrThrow({ where: { cities: { some: {} } }, include: { cities: { take: 1 } } });
  countryId = country.id;
  cityId = country.cities[0].id;
});
after(async () => api.close());

let n = 0;
async function member(dateOfBirth = '1995-05-10') {
  n += 1;
  const email = `hb-${stamp}-${n}@test.local`;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Host Tester', email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username: `hb_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (dateOfBirth !== '1995-05-10') await prisma.user.update({ where: { id: r.body.user.id }, data: { dateOfBirth: new Date(dateOfBirth) } });
  return { token: r.body.token as string, id: r.body.user.id as string, username: r.body.user.username as string };
}

const soon = (days: number, hour = 9) => {
  const d = new Date(Date.now() + days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

function listing(optionKey: string, extra: Record<string, any> = {}) {
  const base: Record<string, any> = {
    optionKey,
    title: `Hosted ${optionKey} ${stamp}`,
    description: 'A friendly gathering for everyone who wants to take part this week.',
    details: {},
    schedule: { type: 'ONE_TIME', startsAt: soon(5), endsAt: soon(5, 11) },
    location: { mode: 'IN_PERSON', countryId, cityId, meetingPoint: 'Main gate of the park' },
    participation: { price: 0, capacity: 20 },
    host: { organiserPhone: '+255700000000' },
    acceptedRules: true,
  };
  for (const [k, v] of Object.entries(extra)) base[k] = typeof v === 'object' && v && !Array.isArray(v) && base[k] ? { ...base[k], ...v } : v;
  return base;
}

/** Fills the required category details from the config, so the test follows the catalogue. */
async function withDetails(token: string, body: Record<string, any>) {
  const config = await api.request('GET', '/host/builder/config', { token });
  const option = config.body.options.find((o: any) => o.key === body.optionKey);
  assert.ok(option, `option ${body.optionKey} is offered`);
  for (const field of option.fields) {
    if (!field.required || body.details[field.key] !== undefined) continue;
    body.details[field.key] =
      field.type === 'number' ? field.min ?? 1 : field.type === 'toggle' ? true : field.type === 'select' ? field.options[0] : field.type === 'chips' || field.type === 'list' ? [field.options?.[0] ?? 'Item'] : 'Provided';
  }
  return body;
}

describe('H1 hosting builder', () => {
  test('config is for signed-in members and lists the catalogue', async () => {
    assert.equal((await api.request('GET', '/host/builder/config')).status, 401);
    const m = await member();
    const r = await api.request('GET', '/host/builder/config', { token: m.token });
    assert.equal(r.status, 200);
    const keys = r.body.options.map((o: any) => o.key);
    for (const key of ['running', 'conference', 'group-trip']) assert.ok(keys.includes(key), key);
    assert.deepEqual(r.body.destinations, [], 'trip destinations only for verified organisers');
    assert.equal(r.body.context.organizerId, undefined);
  });

  test('drafts save, update, list and delete for their owner only', async () => {
    const a = await member();
    const b = await member();
    const made = await api.request('POST', '/host/builder/drafts', { token: a.token, body: { optionKey: 'running', destination: 'ACTIVITY', title: 'Morning run', data: { step: 2 } } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await api.request('PUT', `/host/builder/drafts/${made.body.id}`, { token: a.token, body: { optionKey: 'running', destination: 'ACTIVITY', title: 'Morning run 5k', data: { step: 3 } } })).status, 200);
    const mine = await api.request('GET', '/host/builder/drafts', { token: a.token });
    assert.equal(mine.body.items.length, 1);
    assert.equal(mine.body.items[0].title, 'Morning run 5k');
    assert.equal((await api.request('GET', `/host/builder/drafts/${made.body.id}`, { token: b.token })).status, 404);
    assert.equal((await api.request('POST', '/host/builder/drafts', { token: a.token, body: { optionKey: 'running', destination: 'EVENT' } })).status, 400);
    assert.equal((await api.request('DELETE', `/host/builder/drafts/${made.body.id}`, { token: a.token })).status, 200);
    assert.equal((await api.request('GET', '/host/builder/drafts', { token: a.token })).body.items.length, 0);
  });

  test('a free activity is published straight into Activities, once per draft', async () => {
    const m = await member();
    const draft = await api.request('POST', '/host/builder/drafts', { token: m.token, body: { optionKey: 'running', destination: 'ACTIVITY', title: 'Run' } });
    const body = await withDetails(m.token, listing('running', { draftId: draft.body.id, location: { privateLocation: 'Behind the blue kiosk, gate 3' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.type, 'ACTIVITY');
    assert.equal(r.body.status, 'PUBLISHED');
    const row = await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.equal(row.builderKey, 'running');
    assert.equal(row.organiserUserId, m.id);
    assert.equal(await prisma.event.count({ where: { title: body.title } }), 0, 'never duplicated into events');

    // The same draft cannot be published twice.
    const again = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(again.status, 409);
    assert.equal(await prisma.activity.count({ where: { title: body.title } }), 1);

    // The private meeting point is never public, but the host sees it.
    const anon = await api.request('GET', `/public/activities/${r.body.slug}`);
    assert.equal(anon.status, 200);
    assert.equal(anon.body.activity.privateLocation, undefined);
    assert.equal(anon.body.activity.hasPrivateLocation, true);
    assert.ok(!JSON.stringify(anon.body).includes('blue kiosk'));
    const stranger = await member();
    const seen = await api.request('GET', `/public/activities/${r.body.slug}`, { token: stranger.token });
    assert.equal(seen.body.viewer.privateLocation, null);
    const host = await api.request('GET', `/public/activities/${r.body.slug}`, { token: m.token });
    assert.equal(host.body.viewer.privateLocation, 'Behind the blue kiosk, gate 3');
  });

  test('a phone number is optional: the profile number is used, and it is never public', async () => {
    const m = await member();
    await prisma.user.update({ where: { id: m.id }, data: { phone: '+255711222333' } });
    const body = await withDetails(m.token, listing('running', { title: `No phone run ${stamp}`, host: { organiserPhone: undefined } }));
    delete body.host.organiserPhone;
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const row = await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.equal(row.organiserPhone, '+255711222333');
    const anon = await api.request('GET', `/public/activities/${r.body.slug}`);
    assert.ok(!JSON.stringify(anon.body).includes('711222333'), 'phone is not exposed publicly');

    // No phone anywhere still publishes.
    const bare = await member();
    const body2 = await withDetails(bare.token, listing('running', { title: `Bare run ${stamp}`, host: {} }));
    delete body2.host.organiserPhone;
    const r2 = await api.request('POST', '/host/builder/publish', { token: bare.token, body: body2 });
    assert.equal(r2.status, 201, JSON.stringify(r2.body));

    // A number that is given must be a full one.
    const short = await withDetails(bare.token, listing('running', { title: `Short phone ${stamp}`, host: { organiserPhone: '123' } }));
    const r3 = await api.request('POST', '/host/builder/publish', { token: bare.token, body: short });
    assert.equal(r3.status, 422);
  });

  test('a recurring activity is one listing with separate sessions', async () => {
    const m = await member();
    const body = await withDetails(
      m.token,
      listing('running', { title: `Weekly run ${stamp}`, schedule: { type: 'RECURRING', startsAt: soon(1, 6), endsAt: undefined, repeatEvery: 'WEEKLY', repeatDays: [new Date(soon(1, 6)).getUTCDay()], repeatUntil: soon(29, 6) } }),
    );
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await prisma.activity.count({ where: { title: body.title } }), 1);
    const sessions = await prisma.activitySession.count({ where: { activityId: r.body.id } });
    assert.ok(sessions >= 4, `expected weekly sessions, got ${sessions}`);
  });

  test('paid or large activities go to review', async () => {
    const m = await member();
    const body = await withDetails(m.token, listing('running', { title: `Paid run ${stamp}`, participation: { price: 5000, paymentInstructions: 'Pay at the start' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'PENDING_REVIEW');
    assert.equal(r.body.review, true);
    const big = await withDetails(m.token, listing('running', { title: `Big run ${stamp}`, participation: { capacity: 500 } }));
    assert.equal((await api.request('POST', '/host/builder/publish', { token: m.token, body: big })).body.status, 'PENDING_REVIEW');
    // Pending listings are not public.
    const slug = (await prisma.activity.findUniqueOrThrow({ where: { id: r.body.id } })).slug;
    assert.equal((await api.request('GET', `/public/activities/${slug}`)).status, 404);
  });

  test('nightlife is refused for under-18s', async () => {
    const teen = await member(new Date(Date.now() - 16 * 365.25 * 86400000).toISOString().slice(0, 10));
    const body = await withDetails(teen.token, listing('nightlife', { title: `Night ${stamp}`, location: { venue: 'Club Venue' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: teen.token, body });
    assert.equal(r.status, 403, JSON.stringify(r.body));
  });

  test('events: community events publish, official and paid need organisers, conferences are reviewed', async () => {
    const m = await member();
    const community = await withDetails(m.token, listing('community-event', { title: `Clean-up ${stamp}` }));
    const ok = await api.request('POST', '/host/builder/publish', { token: m.token, body: community });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.type, 'EVENT');
    assert.equal(ok.body.status, 'PUBLISHED');
    const event = await prisma.event.findUniqueOrThrow({ where: { id: ok.body.id }, include: { tickets: true } });
    assert.equal(event.createdById, m.id);
    assert.equal(event.tickets.length, 1);
    assert.equal(await prisma.activity.count({ where: { title: community.title } }), 0);

    const official = await withDetails(m.token, listing('official', { title: `Official ${stamp}` }));
    assert.equal((await api.request('POST', '/host/builder/publish', { token: m.token, body: official })).status, 403);

    const paid = await withDetails(m.token, listing('community-event', { title: `Paid gala ${stamp}`, participation: { price: 10000, paymentInstructions: 'Mobile money' } }));
    assert.equal((await api.request('POST', '/host/builder/publish', { token: m.token, body: paid })).status, 403);

    const conference = await withDetails(m.token, listing('conference', { title: `Conference ${stamp}`, location: { venue: 'City Hall' } }));
    const reviewed = await api.request('POST', '/host/builder/publish', { token: m.token, body: conference });
    assert.equal(reviewed.status, 201, JSON.stringify(reviewed.body));
    assert.equal(reviewed.body.status, 'PENDING_REVIEW');

    const recurring = await withDetails(m.token, listing('community-event', { title: `Weekly event ${stamp}`, schedule: { type: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [1], repeatUntil: soon(20) } }));
    assert.equal((await api.request('POST', '/host/builder/publish', { token: m.token, body: recurring })).status, 422);
  });

  test('trips are for verified organisers and always reviewed', async () => {
    const m = await member();
    const trip = { durationDays: 3, durationNights: 2, departures: [{ startDate: soon(30), endDate: soon(32), capacity: 12 }] };
    const destination = await prisma.destination.findFirstOrThrow();
    const body = await withDetails(
      m.token,
      listing('group-trip', {
        title: `Trip ${stamp}`,
        coverImage: 'https://example.com/cover.jpg',
        description: 'Three days together with guides, transport, meals and plenty of time to explore the area properly.',
        participation: { price: 450000 },
        trip: { ...trip, destinationId: destination.id },
      }),
    );
    assert.equal((await api.request('POST', '/host/builder/publish', { token: m.token, body })).status, 403);

    const organiser = await api.login(ACCOUNTS.organizer);
    const r = await api.request('POST', '/host/builder/publish', { token: organiser, body: { ...body, title: `Organiser trip ${stamp}` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.type, 'TRAVEL');
    assert.equal(r.body.status, 'PENDING_REVIEW');
    const row = await prisma.trip.findUniqueOrThrow({ where: { id: r.body.id }, include: { departures: true } });
    assert.equal(row.departures.length, 1);
  });

  test('invite-only listings are private and stay out of public lists', async () => {
    const m = await member();
    const body = await withDetails(m.token, listing('running', { title: `Secret run ${stamp}`, participation: { joinMode: 'INVITE' } }));
    const r = await api.request('POST', '/host/builder/publish', { token: m.token, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.visibility, 'PRIVATE');
    const list = await api.request('GET', `/public/activities?q=${encodeURIComponent('Secret run')}&pageSize=50`);
    assert.equal(list.status, 200);
    assert.ok(!list.body.items.some((a: any) => a.id === r.body.id), 'private listing is not listed');
    const mine = await api.request('GET', '/host/builder/mine', { token: m.token });
    assert.equal(mine.status, 200);
    assert.ok(JSON.stringify(mine.body).includes(r.body.id));
  });
});
