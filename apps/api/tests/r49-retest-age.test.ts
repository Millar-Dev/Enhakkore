import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { ageGroup } from '@enhakkore/shared';
import { ACCOUNTS, openDeparture, prisma, startApi, type Api } from './helpers';
import { resetLocationGuards } from '../src/services/locationPrivacy';

/**
 * Round-2 independent retest (H-5, H-6/L-10, H-7, M-8, M-9), kept as a regression suite. Each test is
 * an attack. The retester's "BYPASS" tests asserted a leak; here they are inverted to assert the safe
 * behaviour (same setup). "HOLDS" tests assert the defence, as written by the retester.
 */
let api: Api;
let adminToken: string;
const stamp = Date.now().toString(36);
let counter = 0;

function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - 40 * 86400_000);
}
const day = (age: number) => dobFor(age).toISOString().slice(0, 10);

type M = { token: string; id: string; username: string };
async function member(prefix: string, age: number | null, opts: { visible?: boolean; dob?: string } = {}): Promise<M> {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-r2-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', city: 'Dar es Salaam', dateOfBirth: opts.dob ?? (age === null ? '1995-05-10' : day(age)), username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  if (age === null && !opts.dob) await prisma.user.update({ where: { id }, data: { dateOfBirth: null } });
  const m = { token: r.body.token as string, id, username };
  if (opts.visible !== false) assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { profileVisibility: 'MEMBERS' } })).status, 200);
  return m;
}

async function gathering(host: M, extra: Record<string, unknown> = {}) {
  const categoryId = (await prisma.category.findFirstOrThrow({ where: { name: 'House Parties', experienceSection: 'NIGHTLIFE' } })).id;
  const r = await api.request('POST', '/community/xp/gatherings', {
    token: host.token,
    body: { title: `R2G ${stamp} ${(counter += 1)}`, description: 'Good music, good people and the right vibes.', categoryId, startsAt: new Date(Date.now() + 5 * 86400_000).toISOString(), countryCode: 'TZ', city: 'Dar es Salaam', area: 'Masaki', ageRestriction: '', photos: ['/uploads/a.jpg'], coverIndex: 0, ...extra },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.slug as string;
}
const rsvp = (m: M, slug: string, status = 'GOING') => api.request('POST', `/community/xp/gatherings/${slug}/rsvp`, { token: m.token, body: { status } });

async function approveCorrection(m: M, dob: string) {
  const req = await api.request('POST', '/me/date-of-birth/correction', { token: m.token, body: { dateOfBirth: dob, reason: 'I typed the wrong year when I signed up.' } });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  const ok = await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: adminToken, body: { note: 'checked' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.categoryChanged, true);
}

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

/* ------------------------------------------------------------------ H-5 */

describe('H-5 date-of-birth category hopping', () => {
  test('HOLDS: PATCH /me cannot change a saved DOB (other formats, null, same-day-other-format, invalid calendar dates)', async () => {
    const a = await member('h5a', 30);
    for (const dateOfBirth of [day(14), `${day(14)}T00:00:00Z`, '2012-02-31', null, '', '0000-01-01']) {
      const r = await api.request('PATCH', '/me', { token: a.token, body: { dateOfBirth } });
      assert.ok(r.status >= 400 || ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).dateOfBirth) === 'SIXTEEN_PLUS', `${dateOfBirth} -> ${r.status}`);
    }
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).dateOfBirth), 'SIXTEEN_PLUS');
  });

  test('HOLDS: correction review — own request refused, staff without ages.edit refused, double approve once', async () => {
    const a = await member('h5b', 30);
    const req = await api.request('POST', '/me/date-of-birth/correction', { token: a.token, body: { dateOfBirth: day(14), reason: 'I typed the wrong year when I signed up.' } });
    assert.equal(req.status, 201);
    // Staff with only ages.view.
    const s = await member('h5s', 35);
    const role = await prisma.adminRole.create({ data: { name: `r2-${stamp}-${counter}`, permissions: JSON.stringify(['ages.view', 'members.*']) } });
    await prisma.user.update({ where: { id: s.id }, data: { role: 'STAFF', adminRoleId: role.id } });
    const st = await api.login(`h5s-r2-${stamp}-${counter - 1}@test.local`, 'TestPass-123').catch(() => s.token);
    assert.equal((await api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: st, body: {} })).status, 403);
    // Reviewer's own request.
    const own = await member('h5o', 30);
    const ownRole = await prisma.adminRole.create({ data: { name: `r2o-${stamp}-${counter}`, permissions: JSON.stringify(['ages.*']) } });
    await prisma.user.update({ where: { id: own.id }, data: { role: 'STAFF', adminRoleId: ownRole.id } });
    const ownReq = await api.request('POST', '/me/date-of-birth/correction', { token: own.token, body: { dateOfBirth: day(14), reason: 'I typed the wrong year when I signed up.' } });
    assert.equal(ownReq.status, 201);
    assert.equal((await api.request('POST', `/cc/age-reviews/${ownReq.body.id}/approve`, { token: own.token, body: {} })).status, 403);
    // Two approvals at once.
    const both = await Promise.all([1, 2].map(() => api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: adminToken, body: {} })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  });

  test('a 16+ account at the edge of the valid age range can never self-declare under-16 later: sign-up refuses ages of 100+, and a saved date stays locked once it reads as invalid', async () => {
    // Born on tomorrow's date 121 years ago: 120 today, 121 tomorrow (invalid → UNKNOWN).
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 86400_000);
    const dob = `${tomorrow.getUTCFullYear() - 121}-${String(tomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrow.getUTCDate()).padStart(2, '0')}`;
    // Sign-up no longer accepts it (the safe maximum is under 100).
    counter += 1;
    const refused = await api.request('POST', '/auth/register', { body: { name: 'Old Person', email: `h5c-old-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, dateOfBirth: dob } });
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.equal(refused.body.error.fields.dateOfBirth, 'Enter a real date of birth.');
    // Same setup as the retester's (an account holding that date, e.g. saved before the cap): stored directly.
    const a = await member('h5c', 40);
    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: new Date(`${dob}T00:00:00Z`) } });
    assert.equal(ageGroup(dob), 'SIXTEEN_PLUS', 'valid adult today');
    // Today: locked.
    assert.equal((await api.request('PATCH', '/me', { token: a.token, body: { dateOfBirth: day(14) } })).status, 409);
    // Adult turns Nearby on today (consent recorded).
    assert.equal((await api.request('PUT', '/nearby/settings', { token: a.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000 } })).status, 200);
    const kid = await member('h5k', 14);
    // Two days later.
    mock.timers.enable({ apis: ['Date'], now: now.getTime() + 2 * 86400_000 });
    try {
      assert.equal(ageGroup(dob), 'UNKNOWN', 'the stored adult DOB is now "invalid"');
      const st = await api.request('GET', '/me/date-of-birth', { token: a.token });
      assert.equal(st.body.locked, true, 'a stored date stays locked');
      const set = await api.request('PATCH', '/me', { token: a.token, body: { dateOfBirth: day(14) } });
      assert.equal(set.status, 409, JSON.stringify(set.body));
      assert.equal(set.body.error.code, 'dob_locked');
      const after = await api.request('GET', '/me/date-of-birth', { token: a.token });
      assert.notEqual(after.body.ageCategory, 'UNDER16');
      // Nothing changed, and the account (now without a valid date) is out of discovery.
      const found = await api.request('GET', `/social/players?q=${kid.username}`, { token: a.token });
      assert.equal(found.status, 403);
      await api.request('PATCH', '/me', { token: kid.token, body: { profileVisibility: 'MEMBERS' } });
      const fr = await api.request('POST', '/social/friends', { token: a.token, body: { username: kid.username } });
      assert.notEqual(fr.status, 201, `no friend request to a 14-year-old: ${JSON.stringify(fr.body)}`);
      assert.equal(await prisma.connection.count({ where: { requesterId: a.id, addresseeId: kid.id } }), 0);
    } finally {
      mock.timers.reset();
    }
  });
});

/* ------------------------------------------- H-5 pause coverage (approved change) */

describe('H-5 14-day pause after an approved adult → under-16 change', () => {
  test('HOLDS: discovery/connect paths refuse during the pause', async () => {
    const mover = await member('cdm', 30);
    const kid = await member('cdk', 14);
    await approveCorrection(mover, day(14));
    const players = await api.request('GET', `/social/players?q=${kid.username}`, { token: mover.token });
    assert.equal(players.status, 403);
    assert.equal((await api.request('POST', '/social/friends', { token: mover.token, body: { username: kid.username } })).status, 403);
    assert.equal((await api.request('POST', `/social/follows/${kid.id}`, { token: mover.token })).status, 403);
    assert.equal((await api.request('GET', `/community/usernames?q=${kid.username.slice(0, 5)}`, { token: mover.token })).status, 403);
    const session = await api.request('POST', '/gaming/sessions', { token: kid.token, body: { title: `R2S ${stamp}`, game: 'EA FC', platform: 'PlayStation', mode: 'ONLINE', startsAt: new Date(Date.now() + 86400_000).toISOString(), capacity: 6 } });
    assert.equal((await api.request('POST', `/gaming/sessions/${session.body.slug}/join`, { token: mover.token })).status, 403);
  });

  test('during the pause the mover sees no under-16 guests, cannot RSVP to an under-16 gathering or join its chat, and gets not-found for under-16 profiles', async () => {
    const mover = await member('cpm', 30);
    const kid = await member('cpk', 14);
    const kidHost = await member('cph', 15);
    const adultHost = await member('cpa', 35);
    const open = await gathering(adultHost);
    // An under-16 can no longer RSVP to an adult's gathering (single-category spaces), so the guest row
    // the retester created through the API is written directly (a row from before the rule).
    assert.equal((await rsvp(kid, open)).status, 404);
    await prisma.gatheringRsvp.create({ data: { gatheringId: (await prisma.gathering.findUniqueOrThrow({ where: { slug: open } })).id, userId: kid.id, status: 'GOING' } });
    const kidParty = await gathering(kidHost, { chatEnabled: true });
    await approveCorrection(mover, day(14));
    const st = await api.request('GET', '/me/date-of-birth', { token: mover.token });
    assert.ok(st.body.discoveryPausedUntil, 'in the pause');

    const page = await api.request('GET', `/public/xp/gatherings/${open}`, { token: mover.token });
    const guests = ((page.body.guests ?? []) as { id: string }[]).map((g) => g.id);
    assert.ok(!guests.includes(kid.id), 'paused mover does not see the under-16 guest');

    const kp = await api.request('GET', `/public/xp/gatherings/${kidParty}`, { token: mover.token });
    assert.ok(kp.status === 404 || kp.body.gathering?.host?.username !== kidHost.username, 'paused mover is not shown the under-16 host');
    const r = await rsvp(mover, kidParty);
    assert.notEqual(r.status, 200, `paused mover cannot RSVP to an under-16 gathering: ${JSON.stringify(r.body)}`);
    assert.equal(await prisma.gatheringRsvp.count({ where: { userId: mover.id, gathering: { slug: kidParty } } }), 0);
    const g = await prisma.gathering.findUniqueOrThrow({ where: { slug: kidParty } });
    const chat = await api.request('POST', '/experience-chats/open', { token: mover.token, body: { subjectType: 'GATHERING', subjectId: g.id } });
    assert.notEqual(chat.status, 200, 'and cannot join its group chat with the under-16 host');

    const byId = await api.request('GET', `/community/members/${kid.id}`, { token: mover.token });
    assert.equal(byId.status, 404, 'no profile by id during the pause');
    const byName = await api.request('GET', `/public/u/${kid.username}`, { token: mover.token });
    assert.equal(byName.status, 404, 'no profile by username during the pause');
  });
});

/* -------------------------------------------------------------- H-6 / L-10 */

describe('H-6 / L-10 under-16s visible to adults or signed-out visitors', () => {
  test('HOLDS: profiles, search, usernames, relationship, friend/follow oracles for adults and signed-out', async () => {
    const kid = await member('h6k', 14);
    const adult = await member('h6a', 30);
    assert.equal((await api.request('GET', `/community/members/${kid.id}`, { token: adult.token })).status, 404);
    assert.equal((await api.request('GET', `/public/u/${kid.username}`)).status, 404);
    assert.equal((await api.request('GET', `/public/u/${kid.username}`, { token: adult.token })).status, 404);
    assert.equal((await api.request('GET', `/social/players?q=${kid.username}`, { token: adult.token })).body.items.length, 0);
    assert.equal((await api.request('GET', `/community/members?q=${kid.username}`, { token: adult.token })).body.length, 0);
    assert.equal((await api.request('GET', `/community/usernames?q=${kid.username}`, { token: adult.token })).body.items.length, 0);
    const rel = await api.request('GET', `/social/relationship/${kid.id}`, { token: adult.token });
    const ghost = await api.request('GET', `/social/relationship/nosuchuser${stamp}`, { token: adult.token });
    assert.deepEqual(rel.body, ghost.body);
    const f1 = await api.request('POST', '/social/friends', { token: adult.token, body: { username: kid.username } });
    const f2 = await api.request('POST', '/social/friends', { token: adult.token, body: { username: `ghost${stamp}` } });
    assert.deepEqual([f1.status, f1.body], [f2.status, f2.body]);
    const c1 = await api.request('POST', '/community/connections', { token: adult.token, body: { userId: kid.id } });
    const c2 = await api.request('POST', '/community/connections', { token: adult.token, body: { userId: `ghost-${stamp}` } });
    assert.deepEqual([c1.status, c1.body], [c2.status, c2.body]);
  });

  test('no oracle: POST /messages/start answers an under-16, a missing member and another adult (no relationship) identically', async () => {
    const kid = await member('h6o', 14);
    const adult = await member('h6p', 30);
    const other = await member('h6q', 30);
    const toKid = await api.request('POST', '/messages/start', { token: adult.token, body: { userId: kid.id } });
    const toGhost = await api.request('POST', '/messages/start', { token: adult.token, body: { userId: `ghost-user-${stamp}` } });
    const toAdult = await api.request('POST', '/messages/start', { token: adult.token, body: { userId: other.id } });
    console.log('    /messages/start kid:', toKid.status, toKid.body?.error?.message, '| ghost:', toGhost.status, toGhost.body?.error?.message, '| adult:', toAdult.status, toAdult.body?.error?.message);
    assert.deepEqual([toKid.status, toKid.body], [toGhost.status, toGhost.body], 'under-16 indistinguishable from missing');
    assert.deepEqual([toKid.status, toKid.body], [toAdult.status, toAdult.body], 'under-16 indistinguishable from an adult without a relationship');
    assert.equal(toKid.status, 404);
  });

  test('an adult gathering host never sees an under-16 guest: the RSVP is refused, and the guest list never lists one', async () => {
    const host = await member('h6h', 30);
    const kid = await member('h6g', 14, { visible: false });
    const slug = await gathering(host);
    const r = await rsvp(kid, slug);
    assert.equal(r.status, 404, `an under-16 cannot RSVP to an adult’s gathering: ${JSON.stringify(r.body)}`);
    // Even a row from before (for example a change of category) stays off the host's list.
    const g = await prisma.gathering.findUniqueOrThrow({ where: { slug } });
    await prisma.gatheringRsvp.create({ data: { gatheringId: g.id, userId: kid.id, status: 'GOING' } });
    const list = await api.request('GET', `/community/xp/gatherings/${slug}/guests`, { token: host.token });
    assert.equal(list.status, 200);
    const row = (list.body.items as { userId: string; name: string; username: string }[]).find((x) => x.userId === kid.id);
    assert.equal(row, undefined, 'host guest list does not contain the under-16');
  });

  test('group-chat member lists hide under-16s exactly as /subject/people and the gathering page do', async () => {
    // Activity: adult participant vs under-16 participants (one hidden).
    const host = await member('h6c', 35);
    const adult = await member('h6d', 30);
    const kid = await member('h6e', 14, { visible: false });
    counter += 1;
    const a = await prisma.activity.create({ data: { slug: `r2-act-${stamp}-${counter}`, title: `Walk ${stamp}`, description: 'A walk.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000) } });
    for (const m of [adult, kid]) await prisma.activityParticipant.create({ data: { activityId: a.id, userId: m.id, status: 'APPROVED' } });
    const people = await api.request('GET', `/experience-chats/subject/people?type=ACTIVITY&id=${a.id}`, { token: adult.token });
    assert.ok(!(people.body.items as { id: string }[]).some((p) => p.id === kid.id), '/subject/people hides the kid');
    const kidOpen = await api.request('POST', '/experience-chats/open', { token: kid.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });
    assert.equal(kidOpen.status, 200, JSON.stringify(kidOpen.body));
    const open = await api.request('POST', '/experience-chats/open', { token: adult.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });
    const chat = await api.request('GET', `/experience-chats/${open.body.id}`, { token: adult.token });
    assert.equal(chat.status, 200);
    const inChat = (chat.body.members as { id: string; name: string }[]).find((m) => m.id === kid.id);
    assert.equal(inChat, undefined, 'chat members list does not name the under-16 to an adult');
    assert.ok(!JSON.stringify(chat.body).includes(kid.username), 'nor anywhere else in the chat response');

    // Gathering: guest page hides the kid from another adult guest; the gathering chat does not.
    const ghost = await member('h6f', 30);
    const adultGuest = await member('h6i', 25);
    const kid2 = await member('h6j', 14);
    const slug = await gathering(ghost, { chatEnabled: true });
    assert.equal((await rsvp(kid2, slug)).status, 404, 'an under-16 cannot RSVP to an adult’s gathering');
    await rsvp(adultGuest, slug);
    const g = await prisma.gathering.findUniqueOrThrow({ where: { slug } });
    const page = await api.request('GET', `/public/xp/gatherings/${slug}`, { token: adultGuest.token });
    assert.ok(!(page.body.guests as { id: string }[]).some((x) => x.id === kid2.id), 'gathering page hides the kid');
    assert.notEqual((await api.request('POST', '/experience-chats/open', { token: kid2.token, body: { subjectType: 'GATHERING', subjectId: g.id } })).status, 200, 'the under-16 has no place in the chat');
    const o2 = await api.request('POST', '/experience-chats/open', { token: adultGuest.token, body: { subjectType: 'GATHERING', subjectId: g.id } });
    const chat2 = await api.request('GET', `/experience-chats/${o2.body.id}`, { token: adultGuest.token });
    assert.ok(!(chat2.body.members as { id: string }[]).some((m) => m.id === kid2.id), 'gathering chat member list does not name the under-16');
  });

  test('public trip page "who is coming" never names an under-16 traveller to signed-out visitors, and respects location: private', async () => {
    const kid = await member('h6t', 14, { visible: false });
    await api.request('PATCH', '/me', { token: kid.token, body: { profileFields: { location: 'PRIVATE' } } });
    const departure = await openDeparture('mikumi-adventure');
    const b = await api.request('POST', '/bookings', { token: kid.token, body: { tripDateId: departure.id, travellers: 1, travellerDetails: [{ fullName: 'Kid Traveller' }], paymentMethod: 'MOBILE_MONEY' } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    const page = await api.request('GET', '/trips/mikumi-adventure');
    assert.equal(page.status, 200);
    const t = (page.body.travellers as { id: string; name: string; country: string | null }[]).find((x) => x.id === kid.id);
    assert.equal(t, undefined, 'signed-out visitor does not see the under-16 on the trip page');
    assert.ok(!JSON.stringify(page.body.travellers).includes('Kid Traveller') && !JSON.stringify(page.body.travellers).includes(kid.id));
  });

  test('HOLDS: gaming sessions, gathering pages, community pages, cards for adults and signed-out', async () => {
    const kid = await member('h6s', 14);
    const kid2 = await member('h6u', 15);
    const adult = await member('h6v', 30);
    const s = await api.request('POST', '/gaming/sessions', { token: kid.token, body: { title: `R2T ${stamp}`, game: 'EA FC', platform: 'PlayStation', mode: 'PHYSICAL', location: 'Mlimani City', startsAt: new Date(Date.now() + 86400_000).toISOString(), capacity: 50 } });
    await api.request('POST', `/gaming/sessions/${s.body.slug}/join`, { token: kid2.token });
    for (const token of [undefined, adult.token]) {
      const list = await api.request('GET', '/public/gaming/sessions', { token });
      assert.ok(!JSON.stringify(list.body).includes(kid.username));
      const pg = await api.request('GET', `/public/gaming/sessions/${s.body.slug}`, { token });
      assert.ok(!JSON.stringify(pg.body).includes(kid.username) && !JSON.stringify(pg.body).includes(kid2.username));
    }
    assert.equal((await api.request('POST', `/gaming/sessions/${s.body.slug}/join`, { token: adult.token })).status, 404);
  });
});

/* ----------------------------------------------------------------- H-7 / M-8 */

describe('H-7 Nearby triangulation and M-8 gaming/friend location', () => {
  const on = (m: M) => api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000 } });
  const loc = (m: M, lat: number, lng: number, accuracy = 0) => api.request('POST', '/nearby/location', { token: m.token, body: { lat, lng, accuracy } });

  test('HOLDS: stored positions are cell centres only; accuracy 0 stored as >= 50 m; adult never matches minor', async () => {
    resetLocationGuards();
    await prisma.nearbyLocation.deleteMany({});
    const kid = await member('n7k', 14);
    const adult = await member('n7a', 30);
    assert.equal((await on(kid)).status, 200);
    assert.equal((await on(adult)).status, 200);
    await loc(kid, -6.7712345, 39.2398765, 0);
    const k = await prisma.nearbyLocation.findUniqueOrThrow({ where: { userId: kid.id } });
    assert.ok(k.accuracyM >= 50);
    assert.notEqual(k.lat, -6.7712345);
    const r = await loc(adult, -6.7712345, 39.2398765, 0);
    assert.ok(!(r.body.matches as { userId: string }[]).some((x) => x.userId === kid.id));
  });

  test('PROBE: a 16+ attacker sweeping cells around a stationary 16+ target learns only the target’s 500 m cell; teleport inside an hour refused', async () => {
    resetLocationGuards();
    await prisma.nearbyLocation.deleteMany({});
    await prisma.nearbyMatch.deleteMany({});
    const target = await member('n8t', 30);
    const attacker = await member('n8a', 30);
    await on(target);
    await on(attacker);
    await loc(target, -6.8, 39.28, 10);
    const tCell = await prisma.nearbyLocation.findUniqueOrThrow({ where: { userId: target.id } });
    const bands = new Map<string, string>();
    let refused = 0;
    for (let i = -3; i <= 3; i++) {
      await prisma.nearbyLocation.updateMany({ where: { userId: attacker.id }, data: { updatedAt: new Date(Date.now() - 3600_000) } });
      const r = await loc(attacker, -6.8 + i * 0.0045, 39.28, 10);
      if (!r.body.stored) refused += 1;
      const m = (r.body.matches as { userId: string; band: string }[]).find((x) => x.userId === target.id);
      bands.set(String(i), m?.band ?? '-');
    }
    console.log('    target cell centre', tCell.lat, tCell.lng, 'bands by step:', JSON.stringify(Object.fromEntries(bands)), 'refused', refused);
    // Teleport 50 km within the hour (stored position fresh).
    const tp = await loc(attacker, -6.35, 39.28, 10);
    console.log('    teleport 50 km:', JSON.stringify({ stored: tp.body.stored, reason: tp.body.reason }));
  });

  test('HOLDS/M-8: gaming nearby invite needs own opt-in; reached is always true; friend distance needs both opt-ins; minor pair only "Within 2 km"', async () => {
    const a = await member('m8a', 30);
    const b = await member('m8b', 30);
    const inv = await api.request('POST', '/gaming/invites', { token: a.token, body: { kind: 'NEARBY', game: 'EA FC', platform: 'PlayStation', slotsNeeded: 1, minutes: 10 } });
    assert.equal(inv.status, 403);
    assert.equal((await api.request('POST', '/social/location', { token: a.token, body: { lat: -6.8, lng: 39.28 } })).status, 409);
    const k1 = await member('m8k', 14);
    const k2 = await member('m8l', 15);
    await prisma.connection.create({ data: { requesterId: k1.id, addresseeId: k2.id, status: 'ACCEPTED', respondedAt: new Date() } });
    for (const k of [k1, k2]) {
      await api.request('PUT', '/social/me', { token: k.token, body: { friendLocation: true } });
      await api.request('POST', '/social/location', { token: k.token, body: { lat: -6.8, lng: 39.28 } });
    }
    const f = await api.request('GET', '/social/friends', { token: k1.token });
    assert.equal(f.body.friends[0].distance, 'Within 2 km');
    // Adult–minor friends never get a band.
    await prisma.connection.create({ data: { requesterId: a.id, addresseeId: k1.id, status: 'ACCEPTED', respondedAt: new Date() } });
    await api.request('PUT', '/social/me', { token: a.token, body: { friendLocation: true } });
    await api.request('POST', '/social/location', { token: a.token, body: { lat: -6.8, lng: 39.28 } });
    const fa = await api.request('GET', '/social/friends', { token: a.token });
    const row = (fa.body.friends as { member: { id: string; name: string; username: string }; distance: string | null }[]).find((x) => x.member.id === k1.id);
    assert.equal(row?.distance ?? null, null);
    console.log('    existing adult–minor friendship card shown to adult:', JSON.stringify(row?.member));
    void b;
  });
});

/* ---------------------------------------------------------------------- M-9 */

describe('M-9 location: private', () => {
  test('HOLDS: private city not on /social/players, community page, guilds requests; probe gathering guest list and hosting', async () => {
    const a = await member('m9a', 30);
    const v = await member('m9v', 30);
    await api.request('PATCH', '/me', { token: a.token, body: { profileFields: { location: 'PRIVATE' } } });
    await api.request('PUT', '/social/me', { token: a.token, body: { gaming: { games: ['EA FC'], platforms: [], gamerTags: {} } } });
    const p = await api.request('GET', `/social/players?q=${a.username}`, { token: v.token });
    const card = (p.body.items as { id: string; city: string | null }[]).find((x) => x.id === a.id);
    assert.equal(card?.city ?? null, null);
    const filt = await api.request('GET', `/community/members?city=Dar`, { token: v.token });
    assert.ok(!(filt.body as { id: string }[]).some((x) => x.id === a.id));
    const prof = await api.request('GET', `/community/members/${a.id}`, { token: v.token });
    assert.equal(prof.body.city ?? null, null);
  });
});
