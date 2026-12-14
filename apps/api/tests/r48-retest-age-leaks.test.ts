import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ageGroup } from '@enhakkore/shared';
import { MOVEMENT, resetLocationGuards, snapToCell } from '../src/services/locationPrivacy';
import { prisma, startApi, type Api } from './helpers';

/**
 * Independent retest (2026-12-14) of H-5, H-6, H-7, M-8, M-9, L-10 at fc35be5.
 * Every assertion states the SAFE behaviour required by the age policy, so a
 * failing test is a bypass. Comments say what each attack tries.
 */
let api: Api;
const stamp = Date.now().toString(36);
let counter = 0;

const BASE = snapToCell(-6.8161, 39.2803, 500);
const at = (northM: number, eastM = 0) => ({ lat: BASE.lat + northM / 111_320, lng: BASE.lng + eastM / (111_320 * Math.cos((BASE.lat * Math.PI) / 180)) });

function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - 40 * 86400_000);
}
const day = (age: number) => dobFor(age).toISOString().slice(0, 10);

type M = { token: string; id: string; username: string };
/** Registers through the real API with the given date of birth (null = legacy account without one). */
async function member(prefix: string, age: number | null, opts: { visible?: boolean; viaApi?: boolean } = {}): Promise<M> {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', city: 'Dar es Salaam', dateOfBirth: opts.viaApi && age !== null ? day(age) : '1995-05-10', username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  if (!opts.viaApi) await prisma.user.update({ where: { id }, data: { dateOfBirth: age === null ? null : dobFor(age) } });
  const m = { token: r.body.token as string, id, username };
  // Visibility is set by the member themselves through PATCH /me (an under-16 can do this).
  if (opts.visible !== false) {
    const v = await api.request('PATCH', '/me', { token: m.token, body: { profileVisibility: 'MEMBERS' } });
    assert.equal(v.status, 200, JSON.stringify(v.body));
  }
  return m;
}

before(async () => {
  api = await startApi();
});
after(async () => api.close());
beforeEach(async () => {
  resetLocationGuards();
  await prisma.platformSetting.deleteMany({ where: { key: 'nearby.config.v1' } });
  await prisma.nearbyLocation.deleteMany({});
  await prisma.nearbyMatch.deleteMany({});
});

/* ------------------------------------------------------------------ H-5 */

describe('H-5 retest: date-of-birth changes', () => {
  test('PATCH /me cannot change a saved DOB in any format', async () => {
    const adult = await member('r5a', 30, { viaApi: true });
    for (const dateOfBirth of [day(14), `${day(14)}T00:00:00Z`, day(14).replace(/-/g, '/'), '2012-02-30', null, '']) {
      const r = await api.request('PATCH', '/me', { token: adult.token, body: { dateOfBirth } });
      assert.ok([409, 422, 400].includes(r.status), `${String(dateOfBirth)} -> ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: adult.id } })).dateOfBirth), 'SIXTEEN_PLUS');
  });

  test('RACE: a legacy account (no DOB) sending concurrent first-DOB PATCHes cannot end in an unreviewed category change', async () => {
    const legacy = await member('r5r', null);
    const bodies = Array.from({ length: 12 }, (_, i) => ({ dateOfBirth: i % 2 === 0 ? day(30) : day(14) }));
    const results = await Promise.all(bodies.map((body) => api.request('PATCH', '/me', { token: legacy.token, body })));
    const statuses = results.map((r) => r.status);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } });
    const audits = await prisma.auditLog.findMany({ where: { entityId: legacy.id, summary: { contains: 'Date of birth added by the member' } }, select: { summary: true } });
    console.log('  [race] statuses', statuses.join(','), '| writes audited:', audits.length, '| final group', ageGroup(row.dateOfBirth), '| ageCategoryChangedAt', row.ageCategoryChangedAt);
    for (const a of audits) console.log('    ', a.summary);
    assert.equal(audits.length, 1, 'exactly one self-service DOB write may succeed; a second write is an unreviewed change');
    assert.equal(row.ageCategoryChangedAt, null, 'no category change may come from the member path');
  });

  test('correction-request race: 8 parallel requests leave exactly one pending', async () => {
    const adult = await member('r5c', 30, { viaApi: true });
    const rs = await Promise.all(Array.from({ length: 8 }, () => api.request('POST', '/me/date-of-birth/correction', { token: adult.token, body: { dateOfBirth: day(14), reason: 'I typed the wrong year when I signed up.' } })));
    const pending = await prisma.dobCorrectionRequest.count({ where: { userId: adult.id, status: 'PENDING' } });
    console.log('  [correction race] statuses', rs.map((r) => r.status).join(','), 'pending rows', pending);
    assert.equal(pending, 1);
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: adult.id } })).dateOfBirth), 'SIXTEEN_PLUS');
  });

  test('RESIDUAL: a brand-new account registered as 14 is Nearby-eligible at once (no review, no pause)', async () => {
    const fakeKid = await member('r5k', 14, { viaApi: true, visible: false });
    const realKid = await member('r5l', 14, { viaApi: true, visible: false });
    for (const m of [fakeKid, realKid]) assert.equal((await api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM: 2000 } })).status, 200);
    await api.request('POST', '/nearby/location', { token: realKid.token, body: { ...at(0), accuracy: 30 } });
    const r = await api.request('POST', '/nearby/location', { token: fakeKid.token, body: { ...at(300), accuracy: 30 } });
    const seen = (r.body.matches as { userId: string }[]).some((m) => m.userId === realKid.id);
    console.log('  [residual] freshly registered "14-year-old" matched a real under-16 on Nearby:', seen);
    // Documented, not asserted: self-declared DOB at sign-up is outside what H-5 fixed.
  });
});

/* ---------------------------------------------- H-6 / L-10: live listings */

describe('H-6 / L-10 retest: adults and signed-out visitors must never see an under-16', () => {
  test('public gaming sessions list: signed-out visitor must not see an under-16 organiser (or where they will be)', async () => {
    const kid = await member('r6s', 14, { viaApi: true });
    const made = await api.request('POST', '/gaming/sessions', {
      token: kid.token,
      body: { title: `Kids FIFA ${stamp}`, game: 'EA FC', platform: 'PlayStation', mode: 'PHYSICAL', startsAt: new Date(Date.now() + 86400_000).toISOString(), capacity: 6, location: 'Mlimani City food court' },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const anon = await api.request('GET', '/public/gaming/sessions');
    const card = (anon.body.items as { slug: string; organiser: string; location: string }[]).find((s) => s.slug === made.body.slug);
    console.log('  [sessions] signed-out sees:', JSON.stringify(card && { organiser: card.organiser, location: card.location }));
    assert.ok(!card || card.organiser !== `@${kid.username}`, 'signed-out visitor sees the under-16 organiser username');
  });

  test('gaming session page: a signed-in adult must not see under-16 players', async () => {
    const kid = await member('r6p', 14, { viaApi: true });
    const adult = await member('r6q', 30, { viaApi: true });
    const made = await api.request('POST', '/gaming/sessions', {
      token: kid.token,
      body: { title: `Kids COD ${stamp}`, game: 'COD Mobile', platform: 'Mobile', mode: 'ONLINE', startsAt: new Date(Date.now() + 86400_000).toISOString(), capacity: 6 },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const page = await api.request('GET', `/public/gaming/sessions/${made.body.slug}`, { token: adult.token });
    console.log('  [session page] adult sees players:', JSON.stringify(page.body.players), 'organiser', page.body.session?.organiser);
    // And the adult can simply join the under-16's session (capacity > 2 = no age check).
    const join2 = await api.request('POST', `/gaming/sessions/${made.body.slug}/join`, { token: adult.token });
    console.log('  [session page] adult join of under-16 session ->', join2.status, JSON.stringify(join2.body).slice(0, 120));
    assert.ok(!(page.body.players as string[]).includes(`@${kid.username}`), 'adult sees the under-16 player');
  });

  test('nightlife gathering: signed-out visitor must not see an under-16 guest (even at an 18+ event)', async () => {
    const host = await member('r6h', 30, { viaApi: true });
    const kid = await member('r6g', 14, { viaApi: true });
    const categoryId = (await prisma.category.findFirstOrThrow({ where: { name: 'House Parties', experienceSection: 'NIGHTLIFE' } })).id;
    const made = await api.request('POST', '/community/xp/gatherings', {
      token: host.token,
      body: { title: `Party ${stamp}`, description: 'Good music, good people and the right vibes.', categoryId, startsAt: new Date(Date.now() + 5 * 86400_000).toISOString(), countryCode: 'TZ', city: 'Dar es Salaam', area: 'Masaki', ageRestriction: '18+', photos: ['/uploads/a.jpg'], coverIndex: 0 },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const rsvp = await api.request('POST', `/community/xp/gatherings/${made.body.slug}/rsvp`, { token: kid.token, body: { status: 'GOING' } });
    console.log('  [gathering] under-16 RSVP to an 18+ gathering ->', rsvp.status, rsvp.body?.status);
    const anon = await api.request('GET', `/public/xp/gatherings/${made.body.slug}`);
    const guests = (anon.body.guests as { username: string }[]).map((g) => g.username);
    console.log('  [gathering] signed-out guest list:', JSON.stringify(guests));
    assert.ok(!guests.includes(kid.username), 'signed-out visitor sees the under-16 guest');
  });

  test('community page: a signed-in adult (not even a member) must not see under-16 members or their private city', async () => {
    const kid = await member('r6c', 14, { viaApi: true });
    const adult = await member('r6d', 30, { viaApi: true });
    await api.request('PATCH', '/me', { token: kid.token, body: { profileFields: { location: 'PRIVATE' } } });
    const community = await prisma.community.findFirstOrThrow({ where: { status: 'PUBLISHED', accessType: 'FREE', isDemo: false } });
    await prisma.communityMember.create({ data: { communityId: community.id, userId: kid.id, status: 'ACTIVE' } });
    const page = await api.request('GET', `/public/communities/${community.slug}`, { token: adult.token });
    assert.equal(page.status, 200, JSON.stringify(page.body).slice(0, 200));
    const hit = (page.body.members as { id: string; username: string; city: string | null }[]).find((m) => m.id === kid.id);
    console.log('  [community page] adult non-member sees:', JSON.stringify(hit));
    assert.equal(hit, undefined, 'adult sees the under-16 member (username, id, city)');
  });

  test('recaps feed: a signed-in adult must not see an under-16 author', async () => {
    const kid = await member('r6r', 14, { viaApi: true });
    const adult = await member('r6t', 30, { viaApi: true });
    const activity = await prisma.activity.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    await prisma.activity.update({ where: { id: activity.id }, data: { isDemo: false } });
    await prisma.activityRecap.create({ data: { activityId: activity.id, userId: kid.id, caption: 'Fun day', media: JSON.stringify([{ url: '/uploads/x.jpg', kind: 'IMAGE' }]) } });
    const byUser = await api.request('GET', `/recaps?user=${kid.username}`, { token: adult.token });
    const feed = await api.request('GET', `/recaps?activity=${activity.id}`, { token: adult.token });
    const seen = [...(byUser.body.items ?? []), ...(feed.body.items ?? [])].find((i: { author: { username: string } }) => i.author.username === kid.username);
    console.log('  [recaps] adult sees under-16 author:', JSON.stringify(seen?.author ?? null));
    assert.equal(seen, undefined, 'adult sees the under-16 recap author');
  });

  test('username oracles: an adult must not learn that a username belongs to an under-16', async () => {
    const kid = await member('r6o', 14, { viaApi: true });
    const peer = await member('r6u', 30, { viaApi: true });
    const adult = await member('r6v', 30, { viaApi: true });
    const friend = (username: string) => api.request('POST', '/social/friends', { token: adult.token, body: { username } });
    const kidR = await friend(kid.username);
    const ghostR = await friend(`nobody_${stamp}`);
    const peerR = await friend(peer.username);
    console.log('  [oracle] friend request by username: under-16 ->', kidR.status, '| nonexistent ->', ghostR.status, '| adult ->', peerR.status);
    const rel = await api.request('GET', `/social/relationship/${kid.id}`, { token: adult.token });
    const relPeer = await api.request('GET', `/social/relationship/${peer.id}`, { token: adult.token });
    console.log('  [oracle] relationship canConnect: under-16 ->', rel.body.canConnect, '| adult ->', relPeer.body.canConnect);
    const community = await prisma.community.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    const inv = await api.request('POST', '/community/invites', { token: adult.token, body: { subjectType: 'COMMUNITY', subjectId: community.id, usernames: [kid.username] } });
    console.log('  [oracle] invite to under-16 username ->', JSON.stringify(inv.body));
    assert.equal(kidR.status, ghostR.status, 'friend request to an under-16 is distinguishable from a nonexistent username');
  });

  test('profiles: unknown-DOB profile to signed-out visitors; minor viewing an adult by id (policy gaps, logged)', async () => {
    const unknown = await member('r6x', null);
    const adult = await member('r6y', 30, { viaApi: true });
    const kid = await member('r6z', 14, { viaApi: true });
    const anon = await api.request('GET', `/public/u/${unknown.username}`);
    const kidSeesAdult = await api.request('GET', `/community/members/${adult.id}`, { token: kid.token });
    const adultSeesKid = await api.request('GET', `/community/members/${kid.id}`, { token: adult.token });
    const anonKid = await api.request('GET', `/public/u/${kid.username}`);
    console.log('  [profiles] signed-out -> unknown-DOB profile', anon.status, '| minor -> adult by id', kidSeesAdult.status, '| adult -> minor by id', adultSeesKid.status, '| signed-out -> minor', anonKid.status);
    assert.equal(adultSeesKid.status, 404);
    assert.equal(anonKid.status, 404);
  });

  test('cooldown gap: during the 14-day pause a member can still follow and guild-invite across their new category', async () => {
    const mover = await member('r6m', 14, { viaApi: true });
    const kid = await member('r6n', 14, { viaApi: true });
    await prisma.user.update({ where: { id: mover.id }, data: { ageCategoryChangedAt: new Date() } });
    const follow = await api.request('POST', `/social/follows/${kid.id}`, { token: mover.token });
    const friendReq = await api.request('POST', '/social/friends', { token: mover.token, body: { userId: kid.id } });
    console.log('  [cooldown] follow ->', follow.status, '| friend request ->', friendReq.status);
    assert.equal(friendReq.status, 403);
  });
});

/* ---------------------------------------------------------------- H-7 / M-8 */

async function nearbyOn(m: M, radiusM = 2000) {
  const r = await api.request('PUT', '/nearby/settings', { token: m.token, body: { consent: true, status: 'ACTIVE', radiusM } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
async function nearbyMove(m: M, pos: { lat: number; lng: number }, accuracy = 0, ageSec = 60) {
  await prisma.nearbyLocation.updateMany({ where: { userId: m.id }, data: { updatedAt: new Date(Date.now() - ageSec * 1000) } });
  const r = await api.request('POST', '/nearby/location', { token: m.token, body: { ...pos, accuracy } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { stored: boolean; throttled: boolean; reason?: string; matches: { userId: string; band: string }[] };
}

describe('H-7 retest: Nearby trilateration', () => {
  test('staying matched (hysteresis) gives a band oracle with no rest period, but it only ever resolves the target cell', async () => {
    const attacker = await member('r7a', 30, { viaApi: true });
    const target = await member('r7t', 30, { viaApi: true });
    await nearbyOn(attacker);
    await nearbyOn(target);
    async function sweep() {
      const replies: string[] = [];
      // 2-D sweep in 250 m steps over a 2 km square; never leaves the 2.6 km exit margin, so no rest applies.
      for (let n = -1000; n <= 1000; n += 250) for (let e = -1000; e <= 1000; e += 500) {
        const r = await nearbyMove(attacker, at(n, e), 0, 120);
        if (!r.stored) { replies.push(`X:${r.reason}`); continue; }
        replies.push(r.matches.find((x) => x.userId === target.id)?.band ?? '-');
      }
      return replies;
    }
    await nearbyMove(target, at(-180, -180), 0);
    await nearbyMove(attacker, at(-1000, -1000), 0, 600);
    const first = await sweep();
    resetLocationGuards();
    await nearbyMove(target, at(180, 180), 0, 600); // still inside the same 500 m cell
    await nearbyMove(attacker, at(-1000, -1000), 0, 600);
    const second = await sweep();
    console.log('  [h7] distinct replies:', [...new Set(first)].join(' '), '| probes', first.length);
    assert.ok(first.filter((x) => x !== '-').length > 1, 'the attacker does get many band readings without waiting');
    assert.deepEqual(second, first, 'moving inside the cell changes nothing: no sub-cell leak');
  });

  test('more than 90 Nearby positions per hour are refused; accuracy 0 still floors at 50 m', async () => {
    const a = await member('r7r', 30, { viaApi: true });
    await nearbyOn(a);
    let refusedAt = -1;
    for (let i = 0; i < MOVEMENT.maxUpdatesPerHour + 3; i += 1) {
      const r = await nearbyMove(a, at((i % 2) * 300), 0, 120);
      if (!r.stored) { refusedAt = i; break; }
    }
    console.log('  [h7] first refused update index', refusedAt);
    assert.equal(refusedAt, MOVEMENT.maxUpdatesPerHour);
    assert.equal((await prisma.nearbyLocation.findUniqueOrThrow({ where: { userId: a.id } })).accuracyM, 50);
  });

  test('a teleport after an hour of silence is accepted (design), a teleport within the hour is not', async () => {
    const a = await member('r7j', 30, { viaApi: true });
    await nearbyOn(a);
    assert.equal((await nearbyMove(a, at(0), 30)).stored, true);
    const jump = await nearbyMove(a, { lat: BASE.lat + 1, lng: BASE.lng }, 30, 60);
    assert.equal(jump.stored, false, 'a 111 km jump in a minute is refused');
  });
});

describe('M-8 / M-9 retest', () => {
  test('/social/location refuses without an opt-in; friend distance needs both; adult–minor friends never get a band', async () => {
    const a = await member('r8a', 30, { viaApi: true });
    const kid = await member('r8k', 14, { viaApi: true });
    const off = await api.request('POST', '/social/location', { token: a.token, body: at(0) });
    assert.equal(off.status, 409);
    await prisma.connection.create({ data: { requesterId: a.id, addresseeId: kid.id, status: 'ACCEPTED', respondedAt: new Date() } });
    for (const m of [a, kid]) {
      assert.equal((await api.request('PUT', '/social/me', { token: m.token, body: { friendLocation: true } })).status, 200);
      assert.equal((await api.request('POST', '/social/location', { token: m.token, body: at(10) })).body.stored, true);
    }
    const friends = await api.request('GET', '/social/friends', { token: a.token });
    const row = (friends.body.friends as { member: { id: string }; distance: string | null }[]).find((f) => f.member.id === kid.id);
    assert.equal(row?.distance ?? null, null);
  });

  test('M-9: a private location is not shown on gaming cards or Match Finder city filters', async () => {
    const viewer = await member('r9v', 30, { viaApi: true });
    const p = await member('r9p', 30, { viaApi: true });
    await api.request('PATCH', '/me', { token: p.token, body: { profileFields: { location: 'PRIVATE' } } });
    const members = await api.request('GET', `/community/members?city=Dar`, { token: viewer.token });
    assert.ok(!(members.body as { id: string }[]).some((m) => m.id === p.id));
    const players = await api.request('GET', `/social/players?q=${p.username}`, { token: viewer.token });
    const card = (players.body.items as { id: string; city: string | null }[]).find((x) => x.id === p.id);
    assert.equal(card?.city ?? null, null);
  });
});
