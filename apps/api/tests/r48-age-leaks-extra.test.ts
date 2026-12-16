import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ageGroup } from '@enhakkore/shared';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Round 48: age-category leaks in live features (follow-up to the independent
 * retest in r48-retest-age-leaks.test.ts). Covers what that file does not:
 * adult joins of under-16 sessions, gathering age restrictions, the 14-day pause
 * on follows / guild invites / friend game invites, /subject/people, unknown-DOB
 * profiles, and oracle indistinguishability (same status and body).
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
async function member(prefix: string, age: number | null, opts: { visible?: boolean } = {}): Promise<M> {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email: `${prefix}-x48-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', city: 'Dar es Salaam', dateOfBirth: age === null ? '1995-05-10' : day(age), username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  if (age === null) await prisma.user.update({ where: { id }, data: { dateOfBirth: null } });
  const m = { token: r.body.token as string, id, username };
  if (opts.visible !== false) assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { profileVisibility: 'MEMBERS' } })).status, 200);
  return m;
}

const session = (token: string, capacity: number, mode: 'ONLINE' | 'PHYSICAL' = 'PHYSICAL') =>
  api.request('POST', '/gaming/sessions', {
    token,
    body: { title: `S48 ${stamp} ${(counter += 1)}`, game: 'EA FC', platform: 'PlayStation', mode, startsAt: new Date(Date.now() + 86400_000).toISOString(), capacity, ...(mode === 'PHYSICAL' ? { location: 'Mlimani City food court' } : {}) },
  });

async function gathering(host: M, ageRestriction = '') {
  const categoryId = (await prisma.category.findFirstOrThrow({ where: { name: 'House Parties', experienceSection: 'NIGHTLIFE' } })).id;
  const r = await api.request('POST', '/community/xp/gatherings', {
    token: host.token,
    body: { title: `G48 ${stamp} ${(counter += 1)}`, description: 'Good music, good people and the right vibes.', categoryId, startsAt: new Date(Date.now() + 5 * 86400_000).toISOString(), countryCode: 'TZ', city: 'Dar es Salaam', area: 'Masaki', ageRestriction, photos: ['/uploads/a.jpg'], coverIndex: 0 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.slug as string;
}
const rsvp = (m: M, slug: string, status = 'GOING') => api.request('POST', `/community/xp/gatherings/${slug}/rsvp`, { token: m.token, body: { status } });

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

describe('gaming sessions belong to the organiser’s age category', () => {
  test('an adult cannot join an under-16 session at any capacity, and a minor cannot join an adult one', async () => {
    const kid = await member('x1k', 14);
    const kid2 = await member('x1l', 15);
    const adult = await member('x1a', 30);
    for (const capacity of [2, 6, 50]) {
      const made = await session(kid.token, capacity);
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const refused = await api.request('POST', `/gaming/sessions/${made.body.slug}/join`, { token: adult.token });
      assert.equal(refused.status, 404, `capacity ${capacity}`);
      assert.equal(refused.body.error.message, 'That session is not available.');
      assert.equal(await prisma.gamingSessionPlayer.count({ where: { session: { slug: made.body.slug }, userId: adult.id } }), 0);
    }
    const kidSession = await session(kid.token, 6);
    assert.equal((await api.request('POST', `/gaming/sessions/${kidSession.body.slug}/join`, { token: kid2.token })).status, 200, 'same category joins');
    const adultSession = await session(adult.token, 6);
    assert.equal((await api.request('POST', `/gaming/sessions/${adultSession.body.slug}/join`, { token: kid.token })).status, 404);
  });

  test('lists and pages: under-16 sessions are not listed to adults or signed-out visitors; the page names nobody and hides the venue', async () => {
    const kid = await member('x2k', 14);
    const kid2 = await member('x2l', 14);
    const adult = await member('x2a', 30);
    const made = await session(kid.token, 6);
    await api.request('POST', `/gaming/sessions/${made.body.slug}/join`, { token: kid2.token });
    const slugs = async (token?: string) => ((await api.request('GET', '/public/gaming/sessions', { token })).body.items as { slug: string }[]).map((s) => s.slug);
    assert.ok(!(await slugs()).includes(made.body.slug), 'signed out');
    assert.ok(!(await slugs(adult.token)).includes(made.body.slug), 'adult');
    assert.ok((await slugs(kid2.token)).includes(made.body.slug), 'another under-16 sees it');
    for (const token of [undefined, adult.token]) {
      const page = await api.request('GET', `/public/gaming/sessions/${made.body.slug}`, { token });
      assert.equal(page.status, 200);
      assert.equal(page.body.session.organiser, null);
      assert.equal(page.body.session.location, null);
      assert.equal(page.body.session.restricted, true);
      assert.ok(!JSON.stringify(page.body).includes(kid.username) && !JSON.stringify(page.body).includes(kid2.username));
    }
    const kidView = await api.request('GET', `/public/gaming/sessions/${made.body.slug}`, { token: kid2.token });
    assert.equal(kidView.body.session.organiser, `@${kid.username}`);
    assert.equal(kidView.body.session.location, 'Mlimani City food court');
    assert.ok(kidView.body.players.includes(`@${kid2.username}`));
  });
});

describe('Social & Nightlife: age restrictions and guest lists', () => {
  test('ageRestriction is enforced on RSVP (unknown date of birth refused); Not going is always allowed', async () => {
    const host = await member('x3h', 30);
    const kid = await member('x3k', 14);
    const seventeen = await member('x3s', 17);
    const twenty = await member('x3t', 20);
    const unknown = await member('x3u', null);
    const slug18 = await gathering(host, '18+');
    const kidR = await rsvp(kid, slug18);
    assert.equal(kidR.status, 403);
    assert.equal(kidR.body.error.code, 'age_restricted');
    assert.equal((await rsvp(kid, slug18, 'MAYBE')).status, 403);
    assert.equal((await rsvp(seventeen, slug18)).status, 403);
    const unknownR = await rsvp(unknown, slug18);
    assert.equal(unknownR.status, 403);
    assert.equal(unknownR.body.error.code, 'dob_required');
    assert.equal((await rsvp(twenty, slug18)).status, 200);
    assert.equal((await rsvp(kid, slug18, 'NOT_GOING')).status, 200);
    assert.equal(await prisma.gatheringRsvp.count({ where: { gathering: { slug: slug18 }, userId: kid.id, status: { in: ['GOING', 'MAYBE'] } } }), 0);
    const slug16 = await gathering(host, '16+');
    assert.equal((await rsvp(kid, slug16)).status, 403);
    assert.equal((await rsvp(seventeen, slug16)).status, 200);
    const open = await gathering(host, '');
    assert.equal((await rsvp(unknown, open)).status, 200, 'no restriction: no date of birth needed');
  });

  test('guest lists follow the viewer’s category; an under-16’s gathering is not shown to adults or signed-out visitors', async () => {
    const host = await member('x4h', 30);
    const kid = await member('x4k', 14);
    const kid2 = await member('x4l', 15);
    const adult = await member('x4a', 25);
    const slug = await gathering(host, '');
    // r49: a gathering is single-category, so an under-16 cannot RSVP to an adult's gathering; the row
    // is written directly (as from before the rule) to check that guest lists still filter it.
    assert.equal((await rsvp(kid, slug)).status, 404);
    await prisma.gatheringRsvp.create({ data: { gatheringId: (await prisma.gathering.findUniqueOrThrow({ where: { slug } })).id, userId: kid.id, status: 'GOING' } });
    assert.equal((await rsvp(adult, slug)).status, 200);
    const names = async (token?: string) => ((await api.request('GET', `/public/xp/gatherings/${slug}`, { token })).body.guests as { username: string }[]).map((g) => g.username);
    assert.ok(!(await names()).includes(kid.username));
    assert.ok(!(await names(adult.token)).includes(kid.username));
    const kidSees = await names(kid2.token);
    assert.ok(kidSees.includes(kid.username));
    assert.ok(!kidSees.includes(adult.username) && !kidSees.includes(host.username), 'an under-16 does not see adult guests');
    const kidPage = await api.request('GET', `/public/xp/gatherings/${slug}`, { token: kid2.token });
    assert.equal(kidPage.body.gathering.host.username, null, 'an adult host is not named to an under-16');
    // A gathering hosted by an under-16.
    const kidSlug = await gathering(kid, '');
    assert.equal((await api.request('GET', `/public/xp/gatherings/${kidSlug}`)).status, 404);
    assert.equal((await api.request('GET', `/public/xp/gatherings/${kidSlug}`, { token: adult.token })).status, 404);
    assert.equal((await rsvp(adult, kidSlug)).status, 404);
    const minorView = await api.request('GET', `/public/xp/gatherings/${kidSlug}`, { token: kid2.token });
    assert.equal(minorView.status, 200);
    assert.equal(minorView.body.gathering.host.username, kid.username);
  });
});

describe('the 14-day pause covers follows, guild invites and friend game invites', () => {
  test('a member in the pause cannot follow, guild-invite or friend-invite; a paused target answers like a missing one', async () => {
    const mover = await member('x5m', 30);
    const peer = await member('x5p', 30);
    const paused = await member('x5q', 30);
    await prisma.user.update({ where: { id: mover.id }, data: { ageCategoryChangedAt: new Date() } });
    const follow = await api.request('POST', `/social/follows/${peer.id}`, { token: mover.token });
    assert.equal(follow.status, 403);
    assert.equal(follow.body.error.code, 'age_cooldown');
    assert.equal(await prisma.follow.count({ where: { followerId: mover.id } }), 0);

    // Guild invite by username while the inviter is paused.
    await prisma.user.update({ where: { id: mover.id }, data: { ageCategoryChangedAt: null } });
    const guild = await api.request('POST', '/gaming/groups', { token: mover.token, body: { kind: 'GUILD', name: `Guild48 ${stamp}`, game: 'Free Fire' } });
    assert.equal(guild.status, 201, JSON.stringify(guild.body));
    await prisma.user.update({ where: { id: mover.id }, data: { ageCategoryChangedAt: new Date() } });
    const inv = await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: mover.token, body: { username: peer.username } });
    assert.equal(inv.status, 403);
    assert.equal(inv.body.error.code, 'age_cooldown');
    assert.equal(await prisma.gamingGroupMember.count({ where: { userId: peer.id } }), 0);

    // Friend game invitation while paused.
    await prisma.connection.create({ data: { requesterId: mover.id, addresseeId: peer.id, status: 'ACCEPTED', respondedAt: new Date() } });
    const game = await api.request('POST', '/gaming/invites', { token: mover.token, body: { kind: 'FRIENDS', game: 'EA FC', platform: 'PlayStation', slotsNeeded: 1 } });
    assert.equal(game.status, 403);
    assert.equal(game.body.error.code, 'age_cooldown');

    // A paused target: follow and guild invite answer exactly like a member that does not exist.
    await prisma.user.update({ where: { id: mover.id }, data: { ageCategoryChangedAt: null } });
    await prisma.user.update({ where: { id: paused.id }, data: { ageCategoryChangedAt: new Date() } });
    const fPaused = await api.request('POST', `/social/follows/${paused.id}`, { token: mover.token });
    const fGhost = await api.request('POST', `/social/follows/no-such-user-${stamp}`, { token: mover.token });
    assert.deepEqual([fPaused.status, fPaused.body], [fGhost.status, fGhost.body]);
    const iPaused = await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: mover.token, body: { username: paused.username } });
    const iGhost = await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: mover.token, body: { username: `ghost_${stamp}` } });
    assert.deepEqual([iPaused.status, iPaused.body], [iGhost.status, iGhost.body]);
    // Out of the pause everything works again.
    assert.equal((await api.request('POST', `/social/follows/${peer.id}`, { token: mover.token })).status, 201);
    assert.equal((await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: mover.token, body: { username: peer.username } })).status, 200);
  });
});

describe('activity participants (/experience-chats/subject/people)', () => {
  test('participants see only their own category (hidden under-16s never to adults); the organiser sees everyone', async () => {
    const host = await member('x6h', 35);
    const adult = await member('x6a', 30);
    const kid = await member('x6k', 14, { visible: false });
    const kid2 = await member('x6l', 15);
    counter += 1;
    const a = await prisma.activity.create({ data: { slug: `x48-act-${stamp}-${counter}`, title: `Walk ${stamp}`, description: 'A walk.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000) } });
    for (const m of [adult, kid, kid2]) await prisma.activityParticipant.create({ data: { activityId: a.id, userId: m.id, status: 'APPROVED' } });
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: kid.id } })).profileVisibility, 'HIDDEN');
    const ids = async (m: M) => {
      const r = await api.request('GET', `/experience-chats/subject/people?type=ACTIVITY&id=${a.id}`, { token: m.token });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return (r.body.items as { id: string }[]).map((p) => p.id);
    };
    const adultSees = await ids(adult);
    assert.ok(!adultSees.includes(kid.id) && !adultSees.includes(kid2.id), 'adult sees no under-16 participant');
    const kidSees = await ids(kid2);
    assert.ok(!kidSees.includes(adult.id), 'an under-16 does not see adult participants');
    assert.ok(!kidSees.includes(kid.id), 'a hidden profile is not listed to other participants');
    assert.ok((await ids(kid)).includes(kid.id), 'a member always sees themselves');
    const hostSees = await ids(host);
    for (const m of [adult, kid, kid2]) assert.ok(hostSees.includes(m.id), 'the organiser sees every participant');
  });
});

describe('profiles without a valid date of birth', () => {
  test('are 404 to signed-out visitors and other members, and open to the member themselves and the team', async () => {
    const unknown = await member('x7u', null);
    const adult = await member('x7a', 30);
    assert.equal((await api.request('GET', `/public/u/${unknown.username}`)).status, 404);
    assert.equal((await api.request('GET', `/public/u/${unknown.username}`, { token: adult.token })).status, 404);
    assert.equal((await api.request('GET', `/community/members/${unknown.id}`, { token: adult.token })).status, 404);
    assert.equal((await api.request('GET', `/community/members/${unknown.id}`, { token: unknown.token })).status, 200);
    assert.equal((await api.request('GET', `/public/u/${unknown.username}`, { token: unknown.token })).status, 200);
    assert.equal((await api.request('GET', `/community/members/${unknown.id}`, { token: adminToken })).status, 200);
    // A valid adult profile is unchanged.
    assert.equal((await api.request('GET', `/public/u/${adult.username}`)).status, 200);
  });
});

describe('oracles: a cross-category refusal is indistinguishable from a missing member', () => {
  test('friend request, follow, relationship, invites, guild invite and recaps by username give identical answers', async () => {
    const kid = await member('x8k', 14);
    const adult = await member('x8a', 30);
    const ghostName = `ghost_${stamp}`;
    const ghostId = `ghost-id-${stamp}`;
    const same = (a: { status: number; body: unknown }, b: { status: number; body: unknown }, what: string) => assert.deepEqual([a.status, a.body], [b.status, b.body], what);

    same(await api.request('POST', '/social/friends', { token: adult.token, body: { username: kid.username } }), await api.request('POST', '/social/friends', { token: adult.token, body: { username: ghostName } }), 'friend by username');
    same(await api.request('POST', '/social/friends', { token: adult.token, body: { userId: kid.id } }), await api.request('POST', '/social/friends', { token: adult.token, body: { userId: ghostId } }), 'friend by id');
    same(await api.request('POST', '/community/connections', { token: adult.token, body: { userId: kid.id } }), await api.request('POST', '/community/connections', { token: adult.token, body: { userId: ghostId } }), 'community connection');
    same(await api.request('POST', `/social/follows/${kid.id}`, { token: adult.token }), await api.request('POST', `/social/follows/${ghostId}`, { token: adult.token }), 'follow');
    same(await api.request('GET', `/social/relationship/${kid.id}`, { token: adult.token }), await api.request('GET', `/social/relationship/${ghostId}`, { token: adult.token }), 'relationship');
    same(await api.request('GET', `/social/relationship/${adult.id}`, { token: kid.token }), await api.request('GET', `/social/relationship/${ghostId}`, { token: kid.token }), 'relationship, minor viewing an adult');
    same(await api.request('GET', `/recaps?user=${kid.username}`, { token: adult.token }), await api.request('GET', `/recaps?user=${ghostName}`, { token: adult.token }), 'recaps by username');
    same(await api.request('GET', `/public/u/${kid.username}`), await api.request('GET', `/public/u/${ghostName}`), 'public profile');

    const community = await prisma.community.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    const invite = (username: string) => api.request('POST', '/community/invites', { token: adult.token, body: { subjectType: 'COMMUNITY', subjectId: community.id, usernames: [username] } });
    const kidInv = await invite(kid.username);
    const ghostInv = await invite(ghostName);
    assert.equal(kidInv.status, ghostInv.status);
    assert.deepEqual(kidInv.body, { sent: 0, notFound: [kid.username] });
    assert.deepEqual(ghostInv.body, { sent: 0, notFound: [ghostName] });
    assert.equal(await prisma.notification.count({ where: { userId: kid.id, type: 'INVITATION' } }), 0);

    const guild = await api.request('POST', '/gaming/groups', { token: adult.token, body: { kind: 'GUILD', name: `Guild48o ${stamp}`, game: 'Free Fire' } });
    assert.equal(guild.status, 201, JSON.stringify(guild.body));
    same(await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: adult.token, body: { username: kid.username } }), await api.request('POST', `/gaming/groups/${guild.body.slug}/invite`, { token: adult.token, body: { username: ghostName } }), 'guild invite');

    // Same category still works, and the relationship still offers to connect.
    const peer = await member('x8p', 28);
    assert.equal((await api.request('GET', `/social/relationship/${peer.id}`, { token: adult.token })).body.canConnect, true);
    assert.equal((await api.request('POST', '/social/friends', { token: adult.token, body: { username: peer.username } })).status, 201);
  });
});

describe('community pages and recap comments', () => {
  test('community page: members and organisers by category; a private city is never shown', async () => {
    const kid = await member('x9k', 14);
    const adult = await member('x9a', 30);
    const adultPrivate = await member('x9p', 31);
    await api.request('PATCH', '/me', { token: adultPrivate.token, body: { profileFields: { location: 'PRIVATE' } } });
    const community = await prisma.community.findFirstOrThrow({ where: { status: 'PUBLISHED', accessType: 'FREE', isDemo: false } });
    await prisma.communityMember.create({ data: { communityId: community.id, userId: kid.id, status: 'ACTIVE', role: 'MODERATOR' } });
    await prisma.communityMember.create({ data: { communityId: community.id, userId: adultPrivate.id, status: 'ACTIVE' } });
    const page = await api.request('GET', `/public/communities/${community.slug}`, { token: adult.token });
    const members = page.body.members as { id: string; city: string | null }[];
    assert.equal(members.find((m) => m.id === kid.id), undefined);
    const priv = members.find((m) => m.id === adultPrivate.id);
    assert.ok(priv, 'a same-category member is listed');
    assert.equal(priv!.city, null, 'private location hidden');
    assert.ok(!(page.body.organisers as { name: string }[]).some((o) => o.name === `@${kid.username}`), 'an under-16 moderator is not named to adults');
    const anon = await api.request('GET', `/public/communities/${community.slug}`);
    assert.ok(!(anon.body.organisers as { name: string }[]).some((o) => o.name === `@${kid.username}`), 'nor to signed-out visitors');
    // People list for members (xp) also respects a private location.
    await prisma.communityMember.create({ data: { communityId: community.id, userId: adult.id, status: 'ACTIVE' } });
    const people = await api.request('GET', `/community/xp/communities/${community.slug}/people`, { token: adult.token });
    assert.equal(people.status, 200, JSON.stringify(people.body));
    assert.equal((people.body.items as { id: string; city: string | null }[]).find((m) => m.id === adultPrivate.id)?.city ?? null, null);
    await prisma.communityMember.deleteMany({ where: { communityId: community.id, userId: { in: [kid.id, adult.id, adultPrivate.id] } } });
  });

  test('recap comments by an under-16 are not shown to adults or signed-out visitors', async () => {
    const author = await member('xak', 30);
    const kid = await member('xal', 14);
    const adult = await member('xam', 29);
    // A public author, so signed-out visitors may open the recap at all.
    await prisma.user.update({ where: { id: author.id }, data: { profileVisibility: 'PUBLIC' } });
    const activity = await prisma.activity.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    await prisma.activity.update({ where: { id: activity.id }, data: { isDemo: false } });
    const recap = await prisma.activityRecap.create({ data: { activityId: activity.id, userId: author.id, caption: 'Day out', media: JSON.stringify([{ url: '/uploads/y.jpg', kind: 'IMAGE' }]) } });
    await prisma.recapComment.create({ data: { recapId: recap.id, userId: kid.id, body: 'so fun' } });
    await prisma.recapComment.create({ data: { recapId: recap.id, userId: adult.id, body: 'great' } });
    for (const token of [undefined, adult.token]) {
      const r = await api.request('GET', `/recaps/${recap.id}/comments`, { token });
      assert.equal(r.status, 200);
      const names = (r.body as { author: { username: string } }[]).map((c) => c.author.username);
      assert.ok(!names.includes(kid.username));
      assert.ok(names.includes(adult.username));
    }
  });
});

describe('date of birth: concurrent first writes', () => {
  test('the same first date sent many times at once is saved once, and every request succeeds', async () => {
    const legacy = await member('xbd', null);
    const results = await Promise.all(Array.from({ length: 6 }, () => api.request('PATCH', '/me', { token: legacy.token, body: { dateOfBirth: day(30) } })));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200, 200]);
    const audits = await prisma.auditLog.count({ where: { entityId: legacy.id, summary: { contains: 'Date of birth added by the member' } } });
    assert.equal(audits, 1);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.equal(ageGroup(row.dateOfBirth), 'SIXTEEN_PLUS');
    assert.equal(row.ageCategoryChangedAt, null);
  });

  test('mixed first dates at once: exactly one wins, the others get 409 dob_locked', async () => {
    const legacy = await member('xbe', null);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => api.request('PATCH', '/me', { token: legacy.token, body: { dateOfBirth: i % 2 ? day(14) : day(30) } })));
    const row = await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } });
    const winning = row.dateOfBirth!.toISOString().slice(0, 10);
    for (const [i, r] of results.entries()) {
      const sent = i % 2 ? day(14) : day(30);
      if (sent === winning) assert.equal(r.status, 200);
      else {
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'dob_locked');
      }
    }
    assert.equal(row.ageCategoryChangedAt, null);
  });
});
