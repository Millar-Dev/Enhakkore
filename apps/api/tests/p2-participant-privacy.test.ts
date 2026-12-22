import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';
import { setOwnerVisible } from '../src/services/ownerPresence';

/**
 * Who is named in lists of people taking part in something: invitation guests, trip travellers,
 * activity and event participants, community members, and the chats, profiles and other pages that could
 * give the same names away. Every check is a direct API request, and looks at the whole answer.
 *
 * The cast, all at everything: `viewer` looks; `friend` may be named; `hidden` has a hidden profile;
 * `blocker` blocked the viewer; `blocked` was blocked by the viewer; `suspended` is suspended.
 */

let api: Api;
let adminToken: string;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;

interface Person { token: string; id: string; username: string; name: string; avatar: string }
async function member(prefix: string): Promise<Person> {
  n += 1;
  const username = `${prefix.slice(0, 9)}_${stamp}${n}`;
  const name = `${prefix[0]!.toUpperCase()}${prefix.slice(1)}${stamp} Surname${prefix}${stamp}`;
  const r = await api.request('POST', '/auth/register', { body: { name, email: `${username}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const avatar = `https://img.test/${username}.png`;
  await prisma.user.update({ where: { id: r.body.user.id }, data: { avatarUrl: avatar } });
  return { token: r.body.token, id: r.body.user.id, username, name, avatar };
}

/** Everything that identifies a person: account id, username, picture and name. */
const traces = (p: Person) => [p.id, p.username, p.avatar, p.name, p.name.split(' ')[0]!];
function absent(body: unknown, person: Person, why: string) {
  const raw = JSON.stringify(body);
  for (const t of traces(person)) assert.ok(!raw.includes(t), `${why}: found "${t}"`);
}
const names = (list: { id?: string; userId?: string }[], ...people: Person[]) => people.map((p) => list.some((x) => (x.id ?? x.userId) === p.id));

let host: Person; let viewer: Person; let friend: Person; let hidden: Person; let blocker: Person; let blocked: Person; let suspended: Person; let outsider: Person; let owner: Person;
let everyone: Person[];

const get = (path: string, token?: string | null) => api.request('GET', path, { token });

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
  [host, viewer, friend, hidden, blocker, blocked, suspended, outsider, owner] = [await member('host'), await member('viewer'), await member('friend'), await member('hidden'), await member('blocker'), await member('blocked'), await member('suspended'), await member('outsider'), await member('webowner')];
  everyone = [viewer, friend, hidden, blocker, blocked, suspended];
  await prisma.user.update({ where: { id: hidden.id }, data: { profileVisibility: 'HIDDEN' } });
  await prisma.user.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
  await prisma.user.update({ where: { id: owner.id }, data: { role: 'ADMIN', isDemo: false } });
  await prisma.block.createMany({ data: [{ blockerId: blocker.id, blockedId: viewer.id }, { blockerId: viewer.id, blockedId: blocked.id }] });
  await setOwnerVisible(false);
});
after(async () => {
  // Later files share this database: leave no extra owner account behind.
  await prisma.communityMember.deleteMany({ where: { userId: owner.id } });
  await prisma.user.update({ where: { id: owner.id }, data: { role: 'TRAVELER' } });
  await setOwnerVisible(false);
  await api.close();
});

/** The chat of a listing, opened by its organiser, with everyone in it. */
async function chatFor(subjectType: string, subjectId: string, opener: Person, people: Person[]) {
  const opened = await api.request('POST', '/experience-chats/open', { token: opener.token, body: { subjectType, subjectId } });
  assert.ok(opened.status < 300, JSON.stringify(opened.body));
  for (const p of people) await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: opened.body.id, userId: p.id } }, create: { conversationId: opened.body.id, userId: p.id }, update: {} });
  return opened.body.id as string;
}

/* ------------------------------------------------ 1, 4, 5: invitations */

describe('Social & Nightlife invitations', () => {
  let slug: string; let id: string;
  before(async () => {
    n += 1;
    const g = await prisma.gathering.create({ data: { shareCode: `sc${stamp}${n}`, slug: `p2-g-${stamp}`, title: 'Rooftop evening', description: 'Drinks.', hostId: host.id, startsAt: new Date(Date.now() + 5 * 86_400_000), status: 'PUBLISHED', visibility: 'PUBLIC', chatEnabled: true } });
    slug = g.slug; id = g.id;
    for (const p of everyone) await prisma.gatheringRsvp.create({ data: { gatheringId: g.id, userId: p.id, status: 'GOING' } });
  });

  test('a signed-out visitor gets the count and no guest name, username, picture or id', async () => {
    const r = await get(`/public/xp/gatherings/${slug}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.guests, []);
    assert.equal(r.body.counts.going, everyone.length, 'the count stays');
    for (const p of everyone) absent(r.body, p, `signed out, ${p.username}`);
    assert.equal(r.body.gathering.host.id, host.id, 'the host still introduces their own invitation');
  });

  test('an invalid session is treated as signed out', async () => {
    const r = await get(`/public/xp/gatherings/${slug}`, 'not-a-real-token');
    if (r.status === 200) assert.deepEqual(r.body.guests, []);
    for (const p of everyone) absent(r.body, p, 'invalid session');
  });

  test('a signed-in member sees the guests they may see: not hidden, blocked either way, or suspended', async () => {
    const r = await get(`/public/xp/gatherings/${slug}`, viewer.token);
    assert.deepEqual(names(r.body.guests, viewer, friend), [true, true]);
    for (const p of [hidden, blocker, blocked, suspended]) absent(r.body, p, `viewer, ${p.username}`);
    assert.equal(r.body.counts.going, everyone.length, 'the count does not say who was left out');
  });

  test('a block between two others does not hide them from a third member; suspension does', async () => {
    const r = await get(`/public/xp/gatherings/${slug}`, outsider.token);
    assert.deepEqual(names(r.body.guests, viewer, friend, blocker, blocked), [true, true, true, true]);
    absent(r.body, suspended, 'outsider');
    absent(r.body, hidden, 'outsider');
  });

  test('blocking works both ways: neither sees the other', async () => {
    for (const p of [blocker, blocked]) {
      const r = await get(`/public/xp/gatherings/${slug}`, p.token);
      assert.deepEqual(names(r.body.guests, p, friend), [true, true]);
      absent(r.body, viewer, p.username);
    }
  });

  test('a hidden guest still sees themselves, and nobody else does', async () => {
    const r = await get(`/public/xp/gatherings/${slug}`, hidden.token);
    assert.deepEqual(names(r.body.guests, hidden, friend), [true, true]);
  });

  test('the host keeps the full list for managing places; other members cannot open it', async () => {
    const managed = await get(`/community/xp/gatherings/${slug}/guests`, host.token);
    assert.equal(managed.status, 200);
    assert.equal(managed.body.items.length, everyone.length);
    for (const token of [null, viewer.token]) {
      const refused = await get(`/community/xp/gatherings/${slug}/guests`, token);
      assert.ok([401, 403, 404].includes(refused.status), String(refused.status));
      for (const p of everyone) absent(refused.body, p, 'refused');
    }
  });

  test('the invitation chat is not a way around it', async () => {
    const chat = await chatFor('GATHERING', id, host, everyone);
    const r = await get(`/experience-chats/${chat}`, viewer.token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(names(r.body.members, viewer, friend), [true, true]);
    for (const p of [hidden, blocker, blocked, suspended]) absent(r.body, p, `chat, ${p.username}`);
    assert.equal((await get(`/experience-chats/${chat}`)).status, 401);
  });
});

/* --------------------------------------------------- 2: trip travellers */

describe('trip travellers', () => {
  let slug: string; let organizerToken: string;
  before(async () => {
    organizerToken = await api.login(ACCOUNTS.organizer);
    const trip = await prisma.trip.findFirstOrThrow({ where: { slug: 'mikumi-adventure' }, include: { departures: true } });
    slug = trip.slug;
    const like = await prisma.booking.findFirstOrThrow();
    const { id: _id, reference: _reference, createdAt: _c, updatedAt: _u, ...shape } = like as typeof like & { updatedAt?: Date };
    for (const p of everyone) {
      const b = await prisma.booking.create({ data: { ...shape, reference: `P2${stamp}${p.username}`.slice(0, 30), userId: p.id, tripId: trip.id, tripDateId: trip.departures[0]!.id, status: 'CONFIRMED' } });
      if (p === friend) await prisma.review.create({ data: { tripId: trip.id, organizerId: trip.organizerId, userId: p.id, bookingId: b.id, rating: 5, body: `P2 review ${stamp}` } });
    }
  });

  test('a signed-out visitor gets no traveller: no name, picture, country or id', async () => {
    const r = await get(`/trips/${slug}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.travellers, []);
    for (const p of [viewer, hidden, blocker, blocked, suspended]) absent(r.body, p, 'trip, signed out');
    const pub = await get('/public/trips');
    for (const p of everyone) absent(pub.body, p, 'public trips');
  });

  test('a signed-out visitor sees a reviewer’s first name only: no full name and no id', async () => {
    for (const [path, list] of [[`/trips/${slug}`, 'reviews'], [`/trips/${slug}/reviews?pageSize=50`, 'items']] as const) {
      const r = await get(path);
      const review = (r.body[list] as { body: string; author: { id: string; name: string } }[]).find((x) => x.body === `P2 review ${stamp}`);
      assert.ok(review, path);
      assert.equal(review.author.id, '');
      assert.equal(review.author.name, friend.name.split(' ')[0]);
      assert.ok((r.body[list] as { author: { id: string } }[]).every((x) => x.author.id === ''), 'no review leads to an account');
    }
    const signedIn = await get(`/trips/${slug}`, viewer.token);
    assert.equal((signedIn.body.reviews as { body: string; author: { id: string } }[]).find((x) => x.body === `P2 review ${stamp}`)!.author.id, friend.id, 'members see who wrote it, as before');
  });

  test('a signed-in member sees the travellers they may see; the organizer and admins see all', async () => {
    const r = await get(`/trips/${slug}`, viewer.token);
    assert.deepEqual(names(r.body.travellers, viewer, friend), [true, true]);
    for (const p of [hidden, blocker, blocked, suspended]) absent(r.body, p, `trip, ${p.username}`);
    for (const token of [organizerToken, adminToken]) {
      const all = await get(`/trips/${slug}`, token);
      assert.deepEqual(names(all.body.travellers, ...everyone), everyone.map(() => true));
    }
  });
});

/* ------------------------------------- 3, 4, 5: activities and events */

describe('activity and event participants', () => {
  async function activity(attendeesVisible: boolean) {
    n += 1;
    const a = await prisma.activity.create({ data: { slug: `p2-a-${stamp}-${n}`, title: `P2 walk ${stamp} ${n}`, description: 'A walk.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000), attendeesVisible } });
    for (const p of everyone) await prisma.activityParticipant.create({ data: { activityId: a.id, userId: p.id, status: 'APPROVED' } });
    return a;
  }
  async function event(attendeesVisible: boolean) {
    n += 1;
    const e = await prisma.event.create({ data: { slug: `p2-e-${stamp}-${n}`, title: `P2 concert ${stamp} ${n}`, description: 'A concert.', startsAt: new Date(Date.now() + 5 * 86_400_000), status: 'PUBLISHED', chatEnabled: true, managerId: host.id, registrationMode: 'ENHAKKORE', attendeesVisible } });
    for (const p of everyone) await prisma.eventRegistration.create({ data: { reference: `P2${stamp}${n}${p.username}`.slice(0, 40), eventId: e.id, userId: p.id, name: p.name, email: `${p.username}@test.local`, phone: '+255700000000', quantity: 1, amountDue: 0, status: 'CONFIRMED' } });
    return e;
  }
  const people = (kind: string, id: string, token?: string) => get(`/experience-chats/subject/people?type=${kind}&id=${id}`, token);

  for (const kind of ['ACTIVITY', 'EVENT'] as const) {
    const make = kind === 'ACTIVITY' ? activity : event;
    const page = kind === 'ACTIVITY' ? 'activities' : 'events';

    test(`${kind}: signed-out visitors and people who have not joined get no names`, async () => {
      const row = await make(true);
      assert.equal((await people(kind, row.id)).status, 401);
      const out = await people(kind, row.id, outsider.token);
      assert.equal(out.body.visible, false);
      assert.deepEqual(out.body.items, []);
      assert.equal(out.body.count, everyone.length);
      for (const token of [undefined, outsider.token]) {
        const r = await get(`/public/${page}/${row.slug}`, token);
        assert.equal(r.status, 200);
        for (const p of everyone) absent(r.body, p, `${page} page`);
      }
    });

    test(`${kind}: shown — a participant sees who they may; never suspended, hidden or blocked accounts`, async () => {
      const row = await make(true);
      const r = await people(kind, row.id, viewer.token);
      assert.equal(r.body.visible, true);
      assert.deepEqual(names(r.body.items, viewer, friend), [true, true]);
      for (const p of [hidden, blocker, blocked, suspended]) absent(r.body, p, `${kind}, ${p.username}`);
      assert.equal(r.body.count, everyone.length, 'the count is unchanged');
      const byHost = await people(kind, row.id, host.token);
      assert.deepEqual(names(byHost.body.items, viewer, friend, blocker, blocked), [true, true, true, true]);
      absent(byHost.body, suspended, 'organiser');
      assert.deepEqual(names((await people(kind, row.id, adminToken)).body.items, suspended), [true], 'the team still sees a suspended account');
    });

    test(`${kind}: “Show who is going” off — participants get the count only, the organiser and the team the list`, async () => {
      const row = await make(false);
      const r = await people(kind, row.id, viewer.token);
      assert.equal(r.status, 200);
      assert.equal(r.body.visible, false);
      assert.deepEqual(r.body.items, []);
      assert.equal(r.body.count, everyone.length);
      for (const p of everyone) absent(r.body, p, `${kind} off`);
      for (const token of [host.token, adminToken]) {
        const all = await people(kind, row.id, token);
        assert.equal(all.body.visible, true);
        assert.deepEqual(names(all.body.items, viewer, friend), [true, true]);
      }
    });

    test(`${kind}: the chat follows the same choice, and keeps the organiser, moderators and the viewer named`, async () => {
      const off = await make(false);
      const chat = await chatFor(kind, off.id, host, [...everyone, host]);
      const mod = await member('modperson');
      if (kind === 'ACTIVITY') await prisma.activityParticipant.create({ data: { activityId: off.id, userId: mod.id, status: 'APPROVED' } });
      else await prisma.eventRegistration.create({ data: { reference: `P2M${stamp}${n}`, eventId: off.id, userId: mod.id, name: mod.name, email: `${mod.username}@test.local`, phone: '+255700000000', quantity: 1, amountDue: 0, status: 'CONFIRMED' } });
      await prisma.conversationMember.create({ data: { conversationId: chat, userId: mod.id, role: 'MODERATOR' } });
      const r = await get(`/experience-chats/${chat}`, viewer.token);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      for (const p of [friend, hidden, blocker, blocked, suspended]) absent(r.body, p, `${kind} chat off, ${p.username}`);
      assert.deepEqual(names(r.body.members, viewer, host, mod), [true, true, true]);
      assert.ok(r.body.members.some((m: { anonymous?: boolean; name: string }) => m.anonymous && m.name === 'Member'), 'others are “Member”');
      for (const token of [host.token, mod.token]) assert.deepEqual(names((await get(`/experience-chats/${chat}`, token)).body.members, viewer, friend), [true, true], 'who runs or moderates the chat still sees names');
      const on = await make(true);
      const open = await get(`/experience-chats/${await chatFor(kind, on.id, host, everyone)}`, viewer.token);
      assert.deepEqual(names(open.body.members, viewer, friend), [true, true]);
      for (const p of [hidden, blocker, blocked, suspended]) absent(open.body, p, `${kind} chat on, ${p.username}`);
    });
  }

  test('a member’s profile does not name an activity whose participants are not shown', async () => {
    const goer = await member('goer');
    const [on, off] = [await activity(true), await activity(false)];
    for (const a of [on, off]) await prisma.activityParticipant.create({ data: { activityId: a.id, userId: goer.id, status: 'APPROVED' } });
    const slugs = (b: { activities: { slug: string }[] }) => b.activities.map((a) => a.slug).sort();
    assert.deepEqual(slugs((await get(`/community/members/${goer.id}`, viewer.token)).body), [on.slug]);
    assert.deepEqual(slugs((await get(`/community/members/${goer.id}`, goer.token)).body), [on.slug, off.slug].sort(), 'they still see their own');
  });
});

/* ------------------------------------------------- 5, 6: communities */

describe('communities', () => {
  let slug: string; let id: string;
  before(async () => {
    const c = await prisma.community.create({ data: { slug: `p2-c-${stamp}`, name: `P2 community ${stamp}`, summary: 'Walks.', description: 'Walks.', status: 'PUBLISHED', official: true, chatEnabled: true } });
    slug = c.slug; id = c.id;
    // The owner is listed first (joined first) and as ADMIN on this page's old "organisers" list.
    await prisma.communityMember.create({ data: { communityId: c.id, userId: owner.id, role: 'ADMIN', status: 'ACTIVE' } });
    await prisma.communityMember.create({ data: { communityId: c.id, userId: host.id, role: 'ADMIN', status: 'ACTIVE' } });
    for (const p of everyone) await prisma.communityMember.create({ data: { communityId: c.id, userId: p.id, role: p === blocker || p === suspended ? 'MODERATOR' : 'MEMBER', status: 'ACTIVE' } });
  });
  const pages = () => [`/public/communities/${slug}`, `/public/xp/communities/${slug}`, `/community/xp/communities/${slug}/people`];

  test('the invisible website owner is on no community page, for anyone', async () => {
    for (const path of pages()) for (const [who, token] of [['signed out', null], ['member', viewer.token], ['not a member', outsider.token], ['community admin', host.token]] as const) {
      const r = await get(path, token);
      assert.ok(r.status === 200 || (r.status === 401 && !token), `${path} ${who} ${r.status}`);
      absent(r.body, owner, `${path}, ${who}`);
    }
    absent((await get(`/community/xp/communities/${slug}/members`, host.token)).body, owner, 'managers’ list');
    assert.ok(names((await get(`/public/communities/${slug}`, owner.token)).body.members, owner)[0], 'the owner sees their own membership');
  });

  test('when the owner chooses to be visible, the community page names them', async () => {
    await setOwnerVisible(true);
    try {
      assert.ok(names((await get(`/public/communities/${slug}`, viewer.token)).body.members, owner)[0]);
      assert.ok(names((await get(`/community/xp/communities/${slug}/people`, viewer.token)).body.items, owner)[0]);
    } finally {
      await setOwnerVisible(false);
    }
  });

  test('what the invisible owner writes and posts is from “Enhakkore” everywhere it is shown', async () => {
    const chat = await chatFor('COMMUNITY', id, host, everyone);
    const said = await api.request('POST', `/experience-chats/${chat}/messages`, { token: owner.token, body: { body: 'Welcome all' } });
    assert.equal(said.status, 201, JSON.stringify(said.body));
    await prisma.message.create({ data: { conversationId: chat, userId: owner.id, kind: 'IMAGE', body: 'Photo', attachments: JSON.stringify(['https://img.test/x.png']) } });
    const reply = await api.request('POST', `/experience-chats/${chat}/messages`, { token: friend.token, body: { body: 'Thanks', replyToId: said.body.id } });
    assert.equal(reply.body.replyTo.author, 'Enhakkore');
    await api.request('POST', `/experience-chats/${chat}/messages`, { token: owner.token, body: { body: 'Last word' } });
    const secret = [owner.username, owner.avatar, owner.name, owner.name.split(' ')[0]!];
    for (const path of [`/community/xp/communities/${slug}/media`, '/experience-chats', `/experience-chats/${chat}`, `/experience-chats/${chat}/messages`, '/community/groups/inbox', '/me/notifications']) {
      const r = await get(path, viewer.token);
      assert.equal(r.status, 200, `${path} ${r.status}`);
      for (const s of secret) assert.ok(!JSON.stringify(r.body).includes(s), `${path}: found "${s}"`);
    }
    const media = await get(`/community/xp/communities/${slug}/media`, viewer.token);
    assert.equal(media.body.items[0].author.name, 'Enhakkore');
    assert.equal(media.body.items[0].author.id, '');
  });

  test('the owner’s own profile does not list the communities they are invisible in', async () => {
    const r = await get(`/community/members/${owner.id}`, viewer.token);
    if (r.status === 200) assert.deepEqual(r.body.communities, []);
    assert.ok(((await get(`/community/members/${friend.id}`, viewer.token)).body.communities as { slug: string }[]).some((c) => c.slug === slug), 'other members’ communities are listed as before');
  });

  test('members: blocked either way, hidden and suspended accounts are not named, on any of the pages', async () => {
    for (const path of pages()) {
      const r = await get(path, viewer.token);
      for (const p of [hidden, blocker, blocked, suspended]) absent(r.body, p, `${path}, ${p.username}`);
      const list = r.body.members ?? r.body.items;
      if (list) assert.deepEqual(names(list, viewer, friend), [true, true], path);
    }
    for (const path of [pages()[0]!, pages()[2]!]) {
      const r = await get(path, outsider.token);
      assert.deepEqual(names(r.body.members ?? r.body.items, viewer, friend, blocker, blocked), [true, true, true, true], 'a block is between two people only');
    }
  });

  test('signed-out visitors get no member list, and no suspended organiser', async () => {
    const r = await get(`/public/communities/${slug}`);
    assert.deepEqual(r.body.members, []);
    for (const p of [viewer, friend, hidden, blocked, suspended]) absent(r.body, p, 'signed out');
    absent((await get(`/public/xp/communities/${slug}`)).body, suspended, 'signed out, team');
  });

  test('the community chat is not a way around it; managers keep the full list to manage', async () => {
    const chat = await chatFor('COMMUNITY', id, host, everyone);
    const r = await get(`/experience-chats/${chat}`, viewer.token);
    assert.deepEqual(names(r.body.members, viewer, friend), [true, true]);
    for (const p of [hidden, blocker, blocked, suspended, owner]) assert.ok(!JSON.stringify({ m: r.body.members, a: r.body.adminIds, r: r.body.roles, mo: r.body.moderatorIds }).includes(p.id), p.username);
    const managed = await get(`/community/xp/communities/${slug}/members`, host.token);
    assert.deepEqual(names(managed.body.items, ...everyone), everyone.map(() => true));
    assert.equal((await get(`/community/xp/communities/${slug}/members`, viewer.token)).status, 403);
  });
});
