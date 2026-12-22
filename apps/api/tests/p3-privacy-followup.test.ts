import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';
import { setOwnerVisible } from '../src/services/ownerPresence';
import { NEARBY_DEFAULTS, eligibility } from '../src/services/nearby';

/**
 * Three follow-ups to the participant privacy rules (tests/p2-participant-privacy.test.ts), each checked by
 * direct API requests from people who may and may not see something:
 *  1. an invisible website owner cannot be found anywhere members look for people;
 *  2. a private activity is not named on another member's profile;
 *  3. a community's Media names authors by the community chat's age rule.
 */

let api: Api;
let adminToken: string;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;

interface Person { token: string; id: string; username: string; name: string; avatar: string }
async function member(prefix: string, dob = '1994-04-04'): Promise<Person> {
  n += 1;
  const username = `${prefix.slice(0, 9)}_${stamp}${n}`;
  const name = `${prefix[0]!.toUpperCase()}${prefix.slice(1)}${stamp} Surname${prefix}${stamp}`;
  const r = await api.request('POST', '/auth/register', { body: { name, email: `${username}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: dob, username } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const avatar = `https://img.test/${username}.png`;
  await prisma.user.update({ where: { id: r.body.user.id }, data: { avatarUrl: avatar, profileVisibility: 'MEMBERS' } });
  return { token: r.body.token, id: r.body.user.id, username, name, avatar };
}
/** A member of the team with these permissions only. */
async function staff(prefix: string, permissions: string[]): Promise<Person> {
  const p = await member(prefix);
  const role = await prisma.adminRole.create({ data: { name: `p3-${stamp}-${n}`, permissions: JSON.stringify(permissions) } });
  await prisma.user.update({ where: { id: p.id }, data: { role: 'STAFF', adminRoleId: role.id } });
  return p;
}

const get = (path: string, token?: string | null) => api.request('GET', path, { token });
const post = (path: string, token: string, body: unknown) => api.request('POST', path, { token, body });
const marks = (p: Person) => [p.username, p.avatar, p.name, p.name.split(' ')[0]!];
function absent(body: unknown, p: Person, why: string, withId = true) {
  const raw = JSON.stringify(body);
  for (const t of withId ? [p.id, ...marks(p)] : marks(p)) assert.ok(!raw.includes(t), `${why}: found "${t}"`);
}
const has = (body: unknown, p: Person) => JSON.stringify(body).includes(p.username);
const yearsAgo = (y: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 10); };

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
});
after(async () => { await api.close(); });

/* ------------------------------------------- 1: the invisible website owner */

describe('an invisible website owner', () => {
  let owner: Person; let control: Person; let viewer: Person; let helper: Person; let editor: Person;
  let game: { id: string; slug: string }; let ownerCard: string; let controlCard: string;
  let gathering: string; let session: string; let group: string; let trip: string; let activity: string;

  before(async () => {
    owner = await member('webowner'); control = await member('control'); viewer = await member('viewer');
    helper = await staff('helper', ['members.view']); editor = await staff('editor', ['places.view']);
    await prisma.user.update({ where: { id: owner.id }, data: { role: 'ADMIN', isDemo: false } });
    game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME' }, select: { id: true, slug: true } });
    // The owner is at everything a normal member (`control`) is at.
    for (const p of [owner, control]) {
      await prisma.user.update({ where: { id: p.id }, data: { gamingProfile: JSON.stringify({ games: ['Chess'] }), nearbyGaming: true, approxLat: -6.8, approxLng: 39.28, approxLocatedAt: new Date() } });
      const card = await prisma.gamingProfile.create({ data: { userId: p.id, gameId: game.id, gameUsername: `gt-${p.username}`, playerId: `ID-${p.username}` } });
      if (p === owner) ownerCard = card.id; else controlCard = card.id;
    }
    await prisma.gamingProfile.create({ data: { userId: viewer.id, gameId: game.id, gameUsername: 'viewer', playerId: 'v-1' } });
    await prisma.user.update({ where: { id: viewer.id }, data: { nearbyGaming: true, approxLat: -6.8, approxLng: 39.28, approxLocatedAt: new Date() } });
    const soon = new Date(Date.now() + 4 * 86_400_000);
    const g = await prisma.gathering.create({ data: { shareCode: `p3${stamp}`, slug: `p3-g-${stamp}`, title: `P3 evening ${stamp}`, description: 'Drinks.', hostId: owner.id, startsAt: soon, status: 'PUBLISHED', visibility: 'PUBLIC' } });
    for (const p of [owner, control]) await prisma.gatheringRsvp.create({ data: { gatheringId: g.id, userId: p.id, status: 'GOING' } });
    gathering = g.slug;
    const s = await prisma.gamingSession.create({ data: { slug: `p3-s-${stamp}`, organiserId: owner.id, title: `P3 session ${stamp}`, game: 'Chess', platform: 'Mobile', startsAt: soon, capacity: 8, players: { create: [{ userId: owner.id }, { userId: control.id }] } } });
    session = s.slug;
    const made = await post('/gaming/groups', viewer.token, { kind: 'SQUAD', name: `P3 Squad ${stamp}` });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    group = made.body.slug;
    const row = await prisma.gamingGroup.update({ where: { slug: group }, data: { gameId: game.id } });
    for (const p of [owner, control]) await prisma.gamingGroupMember.create({ data: { groupId: row.id, userId: p.id, status: 'ACTIVE' } });
    const t = await prisma.trip.findFirstOrThrow({ where: { slug: 'mikumi-adventure' }, include: { departures: true } });
    trip = t.slug;
    const { id: _id, reference: _r, createdAt: _c, ...shape } = await prisma.booking.findFirstOrThrow();
    for (const p of [owner, control]) await prisma.booking.create({ data: { ...shape, reference: `P3${p.username}`, userId: p.id, tripId: t.id, tripDateId: t.departures[0]!.id, status: 'CONFIRMED' } });
    const a = await prisma.activity.create({ data: { slug: `p3-o-${stamp}`, title: `P3 owner walk ${stamp}`, description: 'A walk.', organiserName: 'Walking club', organiserUserId: owner.id, status: 'PUBLISHED', startsAt: soon } });
    activity = a.slug;
    await setOwnerVisible(false);
  });
  after(async () => {
    // Later files share this database: leave no extra owner account, booking or session behind.
    await prisma.booking.deleteMany({ where: { userId: { in: [owner.id, control.id] } } });
    await prisma.gamingSession.deleteMany({ where: { slug: session } });
    await prisma.gathering.deleteMany({ where: { slug: gathering } });
    await prisma.activity.deleteMany({ where: { slug: activity } });
    await prisma.communityMember.deleteMany({ where: { userId: owner.id } });
    await prisma.user.update({ where: { id: owner.id }, data: { role: 'TRAVELER' } });
    await prisma.user.updateMany({ where: { id: { in: [helper.id, editor.id] } }, data: { role: 'TRAVELER', adminRoleId: null } });
    await setOwnerVisible(false);
  });

  /** Every search for people: the same request finds `control` and must not find the owner. */
  const searches = (p: Person): [string, string][] => [
    ['member search', `/community/members?q=${p.username}`],
    ['member search by name', `/community/members?q=${encodeURIComponent(p.name)}`],
    ['member search by country and username', `/community/members?country=Tanzania&q=${p.username}`],
    ['invite picker', `/community/usernames?q=${p.username.slice(0, 14)}`],
    ['player search', `/social/players?q=${p.username}`],
    ['player search by game', `/social/players?game=Chess&q=${p.username}`],
    ['match finder', `/gaming/players?game=${game.slug}&q=${p.username}`],
    ['match finder by game name', `/gaming/players?game=${game.slug}&q=gt-${p.username}`],
    ['find players for a squad', `/gaming/groups/${group}/find-players?q=${p.username}`],
    ['find players by gaming card', `/gaming/groups/${group}/find-players?q=ID-${p.username}`],
  ];
  /** Pages about one person, and pages that name the people in them. */
  const profiles = (p: Person): [string, string][] => [
    ['profile by id', `/community/members/${p.id}`],
    ['profile by username', `/public/u/${p.username}`],
    ['gaming card', `/gaming/cards/${p === owner ? ownerCard : controlCard}`],
  ];
  const pages = (): [string, string][] => [
    ['invitation', `/public/xp/gatherings/${gathering}`],
    ['gaming session', `/public/gaming/sessions/${session}`],
    ['trip travellers', `/trips/${trip}`],
    ['players nearby', '/gaming/nearby?tab=players&km=10'],
  ];

  test('no search finds them, and the same search finds another member', async () => {
    for (const [what, path] of searches(control)) assert.ok(has((await get(path, viewer.token)).body, control), `${what} finds a normal member`);
    for (const [what, path] of searches(owner)) {
      const r = await get(path, viewer.token);
      assert.equal(r.status, 200, `${what} ${JSON.stringify(r.body)}`);
      absent(r.body, owner, what);
    }
  });

  test('their profile answers exactly like one that does not exist, signed in or out', async () => {
    for (const [what, path] of profiles(control)) assert.equal((await get(path, viewer.token)).status, 200, what);
    const missing = ['/community/members/nosuchmember', '/public/u/nosuchmember', '/gaming/cards/nosuchcard'];
    for (const [i, [what, path]] of profiles(owner).entries()) {
      const r = await get(path, viewer.token);
      assert.equal(r.status, 404, what);
      assert.deepEqual(r.body, (await get(missing[i]!, viewer.token)).body, what);
    }
    assert.equal((await get(`/public/u/${control.username}`)).status, 200);
    assert.equal((await get(`/public/u/${owner.username}`)).status, 404);
    assert.equal((await get(`/recaps?user=${owner.username}`)).status, 404);
  });

  test('knowing their username or account id does not confirm them, and starts nothing', async () => {
    const same = async (what: string, send: (p: { id: string; username: string }) => Promise<{ status: number; body: unknown }>) => {
      const ghost = { id: 'nosuchmember123', username: 'nosuchmember' };
      const [real, none] = [await send(owner), await send(ghost)];
      const blank = (b: unknown, p: { id: string; username: string }) => JSON.parse(JSON.stringify(b).replaceAll(p.username, '·').replaceAll(p.id, '·'));
      assert.equal(real.status, none.status, `${what}: ${JSON.stringify(real.body)}`);
      assert.deepEqual(blank(real.body, owner), blank(none.body, ghost), what);
    };
    await same('relationship', (p) => get(`/social/relationship/${p.id}`, viewer.token));
    await same('friend request by username', (p) => post('/social/friends', viewer.token, { username: p.username }));
    await same('friend request by id', (p) => post('/social/friends', viewer.token, { userId: p.id }));
    await same('follow', (p) => post(`/social/follows/${p.id}`, viewer.token, {}));
    await same('connection', (p) => post('/community/connections', viewer.token, { userId: p.id }));
    await same('private chat', (p) => post('/messages/start', viewer.token, { userId: p.id }));
    await same('squad invitation', (p) => post(`/gaming/groups/${group}/invite`, viewer.token, { username: p.username }));
    await same('listing invitation', async (p) => post('/community/invites', viewer.token, { subjectType: 'ACTIVITY', subjectId: (await prisma.activity.findFirstOrThrow({ where: { slug: activity } })).id, usernames: [p.username] }));
    assert.equal((await post('/gaming/challenges', viewer.token, { kind: 'PLAYER', gameId: game.id, opponentCardId: ownerCard })).status, 404);
    assert.equal(await prisma.connection.count({ where: { addresseeId: owner.id } }), 0);
    assert.equal(await prisma.follow.count({ where: { followingId: owner.id } }), 0);
    // The same requests work for another member.
    assert.equal((await get(`/social/relationship/${control.id}`, viewer.token)).body.username, control.username);
    assert.equal((await post(`/social/follows/${control.id}`, viewer.token, {})).status, 201);
  });

  test('a community manager cannot add them by username, nor a host name them as a co-host', async () => {
    const c = await prisma.community.create({ data: { slug: `p3-m-${stamp}`, name: `P3 club ${stamp}`, summary: 'Walks.', description: 'Walks.', status: 'PUBLISHED', official: true } });
    await prisma.communityMember.create({ data: { communityId: c.id, userId: viewer.id, role: 'ADMIN', status: 'ACTIVE' } });
    const add = (username: string) => post(`/community/xp/communities/${c.slug}/add`, viewer.token, { username });
    const [real, none] = [await add(owner.username), await add('nosuchmember')];
    assert.equal(real.status, 404); assert.deepEqual(real.body, none.body);
    assert.ok((await add(control.username)).status < 300, 'managing members works as before');
    const city = await prisma.city.findFirstOrThrow({ where: { country: { code: 'TZ' } } });
    const publish = (username: string) => post('/host/builder/publish', viewer.token, {
      optionKey: 'running', destination: 'ACTIVITY', title: `P3 run ${stamp}`, description: 'A friendly run for everyone who wants to take part this week.', details: {},
      schedule: { type: 'ONE_TIME', startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }, location: { mode: 'IN_PERSON', countryId: city.countryId, cityId: city.id, meetingPoint: 'Main gate of the park' }, participation: { price: 0, capacity: 20 }, host: { organiserPhone: '+255700000000', coHostUsernames: [username] }, acceptedRules: true,
    });
    assert.match(JSON.stringify((await publish(owner.username)).body), /could not find/);
    assert.doesNotMatch(JSON.stringify((await publish(control.username)).body), /could not find/);
  });

  test('pages do not name them among the people there; counts stay, other people are named', async () => {
    for (const [what, path] of pages()) {
      const r = await get(path, viewer.token);
      assert.equal(r.status, 200, what);
      absent(r.body, owner, what);
      assert.ok(JSON.stringify(r.body).includes(what === 'trip travellers' ? control.id : control.username), `${what} names a normal member`);
      if (what !== 'players nearby') absent((await get(path)).body, owner, `${what}, signed out`);
    }
    const g = (await get(`/public/xp/gatherings/${gathering}`, viewer.token)).body;
    assert.equal(g.counts.going, 2);
    assert.deepEqual([g.gathering.host.id, g.gathering.host.name], ['', 'Enhakkore']);
    assert.equal((await get(`/public/gaming/sessions/${session}`, viewer.token)).body.session.organiser, 'Enhakkore');
    // The squad's member list: not for its other members, but complete for the member who runs it.
    absent((await get(`/public/gaming/groups/${group}`, control.token)).body, owner, 'squad');
    assert.ok(has((await get(`/public/gaming/groups/${group}`, viewer.token)).body, owner), 'the leader manages everyone in it');
  });

  test('listings hosted by them say “Enhakkore”, and an activity page does not introduce them', async () => {
    for (const path of ['/public/xp/explore?tab=activities', `/public/xp/explore?tab=activities&q=${encodeURIComponent(`P3 evening ${stamp}`)}`, '/public/gaming/sessions', `/public/activities/${activity}`]) {
      for (const token of [null, viewer.token]) absent((await get(path, token)).body, owner, path);
    }
    const listed = (await get(`/public/xp/explore?tab=activities&q=${encodeURIComponent(`P3 evening ${stamp}`)}`)).body;
    assert.ok(JSON.stringify(listed).includes('"host":"Enhakkore"'), JSON.stringify(listed).slice(0, 400));
    assert.equal((await get(`/public/activities/${activity}`, viewer.token)).body.host.organiser, null);
  });

  test('Nearby does not show them to anyone', async () => {
    const who = { id: owner.id, status: 'ACTIVE', dateOfBirth: new Date('1994-04-04'), profileVisibility: 'MEMBERS' };
    const config = { ...NEARBY_DEFAULTS, enabled: true };
    await get('/nearby', owner.token);
    assert.equal(eligibility(who, config).ok, false);
    assert.equal(eligibility({ ...who, id: control.id }, config).ok, true);
  });

  test('blocking them from a chat does not reveal their name', async () => {
    const blocker = await member('blocker');
    for (const p of [owner, control]) assert.equal((await post('/community/blocks', blocker.token, { userId: p.id })).status, 201);
    const list = (await get('/community/blocks', blocker.token)).body as { userId: string; name: string }[];
    assert.equal(list.find((b) => b.userId === owner.id)!.name, 'Enhakkore');
    assert.equal(list.find((b) => b.userId === control.id)!.name, control.name);
  });

  test('they still see themselves; the team that may look up accounts still finds them; other team members do not', async () => {
    assert.equal((await get(`/community/members/${owner.id}`, owner.token)).body.name, owner.name);
    assert.equal((await get(`/public/u/${owner.username}`, owner.token)).status, 200);
    assert.equal((await get(`/community/members?q=${control.username}`, owner.token)).body[0].username, control.username, 'their own search works');
    const found = await get(`/community/members?q=${owner.username}`, helper.token);
    assert.ok(has(found.body, owner), JSON.stringify(found.body));
    for (const token of [helper.token, adminToken]) assert.equal((await get(`/community/members/${owner.id}`, token)).status, 200);
    // The team's own search, for accounts without a date of birth to search as a member with.
    const asAdmin = await get(`/community/members?q=${owner.username}`, adminToken);
    assert.ok(asAdmin.status === 403 ? asAdmin.body.error.code === 'dob_required' : has(asAdmin.body, owner), JSON.stringify(asAdmin.body));
    assert.ok(has((await get(`/cc/people/members?q=${owner.username}`, adminToken)).body, owner), 'the Control Centre is unchanged');
    absent((await get(`/community/members?q=${owner.username}`, editor.token)).body, owner, 'a team member without access to accounts');
    assert.equal((await get(`/community/members/${owner.id}`, editor.token)).status, 404);
  });

  test('friendships and private chats they already have go on; a request they sent can be answered', async () => {
    const friend = await member('friend');
    await prisma.connection.create({ data: { requesterId: owner.id, addresseeId: friend.id } });
    const rel = await get(`/social/relationship/${owner.id}`, friend.token);
    assert.equal(rel.body.username, owner.username);
    assert.equal(rel.body.canConnect, true);
    const accepted = await post('/social/friends', friend.token, { userId: owner.id });
    assert.equal(accepted.body.status, 'ACCEPTED');
    assert.ok(has((await get('/social/friends', friend.token)).body, owner));
    const chat = await post('/messages/start', friend.token, { userId: owner.id });
    assert.ok(chat.status < 300, JSON.stringify(chat.body));
    assert.equal((await get(`/messages/${chat.body.id}`, friend.token)).body.member.username, owner.username);
    assert.equal((await post(`/messages/${chat.body.id}/messages`, friend.token, { body: 'Hello' })).status, 201);
  });

  test('when they choose to be visible, they are found like anyone else', async () => {
    await setOwnerVisible(true);
    try {
      for (const [what, path] of [...searches(owner), ...profiles(owner)]) {
        const r = await get(path, viewer.token);
        assert.equal(r.status, 200, what);
        assert.ok(has(r.body, owner), what);
      }
      assert.ok(has((await get(`/public/xp/gatherings/${gathering}`, viewer.token)).body, owner));
      assert.equal((await get(`/public/u/${owner.username}`)).status, 200);
    } finally { await setOwnerVisible(false); }
  });
});

/* ------------------------------------------------ 2: private activity titles */

describe('private activities on other members’ profiles', () => {
  let goer: Person; let host: Person; let companion: Person; let waiting: Person; let stranger: Person; let manager: Person; let editor: Person;
  let open: { id: string; slug: string; title: string }; let closed: typeof open; let quiet: typeof open;

  before(async () => {
    goer = await member('goer'); host = await member('host'); companion = await member('companion'); waiting = await member('waiting'); stranger = await member('stranger');
    manager = await staff('manager', ['activities.view']); editor = await staff('editor', ['places.view']);
    const make = (key: string, extra: object) => prisma.activity.create({ data: { slug: `p3-${key}-${stamp}`, title: `P3 ${key} ${stamp}`, description: 'A walk.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', startsAt: new Date(Date.now() + 3 * 86_400_000), attendeesVisible: true, ...extra } });
    open = await make('open', {});
    closed = await make('closed', { visibility: 'PRIVATE' });
    quiet = await make('quiet', { visibility: 'PRIVATE', attendeesVisible: false });
    for (const a of [open, closed, quiet]) {
      for (const p of [goer, companion]) await prisma.activityParticipant.create({ data: { activityId: a.id, userId: p.id, status: 'APPROVED' } });
      await prisma.activityParticipant.create({ data: { activityId: a.id, userId: waiting.id, status: 'PENDING' } });
      await prisma.activityRecap.create({ data: { activityId: a.id, userId: goer.id, caption: `Recap ${a.slug}` } });
    }
  });
  after(async () => {
    await prisma.activity.deleteMany({ where: { id: { in: [open.id, closed.id, quiet.id] } } });
    await prisma.user.updateMany({ where: { id: { in: [manager.id, editor.id] } }, data: { role: 'TRAVELER', adminRoleId: null } });
  });

  const profile = (token: string) => get(`/community/members/${goer.id}`, token);
  const slugs = (body: { activities: { slug: string }[] }) => body.activities.map((a) => a.slug).sort();

  test('someone who is not in it sees only the public one: no title, no link', async () => {
    for (const p of [stranger, waiting, editor]) {
      const r = await profile(p.token);
      assert.deepEqual(slugs(r.body), [open.slug], p.username);
      for (const a of [closed, quiet]) for (const s of [a.title, a.slug, a.id]) assert.ok(!JSON.stringify(r.body).includes(s), `${p.username}: ${s}`);
    }
  });

  test('its organiser, people with a confirmed place, the team and the member themselves see it', async () => {
    for (const p of [host, companion, manager]) assert.deepEqual(slugs((await profile(p.token)).body), [closed.slug, open.slug], p.username);
    assert.deepEqual(slugs((await profile(goer.token)).body), [closed.slug, open.slug, quiet.slug].sort());
  });

  test('a place that was given up no longer counts', async () => {
    await prisma.activityParticipant.updateMany({ where: { activityId: closed.id, userId: companion.id }, data: { status: 'CANCELLED' } });
    assert.deepEqual(slugs((await profile(companion.token)).body), [open.slug]);
    await prisma.activityParticipant.updateMany({ where: { activityId: closed.id, userId: companion.id }, data: { status: 'APPROVED' } });
  });

  test('neither do the recaps on their profile name it', async () => {
    const list = async (token?: string) => ((await get(`/recaps?user=${goer.username}`, token)).body.items as { activity: { slug: string }; author: { username: string } }[]);
    assert.deepEqual((await list(stranger.token)).map((r) => r.activity.slug), [open.slug]);
    assert.equal((await list(stranger.token))[0]!.author.username, goer.username, 'a recap keeps its author');
    assert.equal((await list(companion.token)).length, 3);
    assert.equal((await list(goer.token)).length, 3);
    const signedOut = JSON.stringify(await list());
    for (const a of [closed, quiet]) assert.ok(!signedOut.includes(a.title));
  });
});

/* ------------------------------------------------ 3: community media authors */

describe('community media authors and age groups', () => {
  let kid: Person; let kid2: Person; let grown: Person; let grown2: Person; let unknown: Person; let paused: Person; let lead: Person; let mod: Person; let team: Person; let outsider: Person;
  let slug: string; let chat: string;

  before(async () => {
    kid = await member('kidone', yearsAgo(14)); kid2 = await member('kidtwo', yearsAgo(14));
    grown = await member('grownone'); grown2 = await member('growntwo'); unknown = await member('unknown'); paused = await member('paused');
    lead = await member('lead'); mod = await member('mod'); team = await staff('team', ['communities.*']); outsider = await member('outsider');
    await prisma.user.update({ where: { id: unknown.id }, data: { dateOfBirth: null } });
    await prisma.user.update({ where: { id: paused.id }, data: { ageCategoryChangedAt: new Date() } });
    const c = await prisma.community.create({ data: { slug: `p3-c-${stamp}`, name: `P3 community ${stamp}`, summary: 'Walks.', description: 'Walks.', status: 'PUBLISHED', official: true, chatEnabled: true } });
    slug = c.slug;
    for (const p of [kid, kid2, grown, grown2, unknown, paused, lead, mod]) await prisma.communityMember.create({ data: { communityId: c.id, userId: p.id, role: p === lead ? 'ADMIN' : p === mod ? 'MODERATOR' : 'MEMBER', status: 'ACTIVE' } });
    const opened = await post('/experience-chats/open', lead.token, { subjectType: 'COMMUNITY', subjectId: c.id });
    chat = opened.body.id;
    for (const p of [kid, grown, unknown]) await prisma.message.create({ data: { conversationId: chat, userId: p.id, kind: 'IMAGE', body: 'Photo', attachments: JSON.stringify([`https://img.test/photo-${p === kid ? 'a' : p === grown ? 'b' : 'c'}.jpg`]) } });
  });
  after(async () => { await prisma.user.updateMany({ where: { id: team.id }, data: { role: 'TRAVELER', adminRoleId: null } }); });

  type Item = { url: string; author: { id: string; name: string; username: string | null; avatarUrl: string | null } };
  const media = async (p: Person) => { const r = await get(`/community/xp/communities/${slug}/media`, p.token); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.items as Item[]; };
  const by = (items: Item[], key: 'a' | 'b' | 'c') => items.find((i) => i.url.endsWith(`photo-${key}.jpg`))!.author;
  const nobody = { id: '', name: 'Member', username: null, avatarUrl: null };

  test('a 16+ member sees the photos of under-16s without who posted them', async () => {
    const items = await media(grown2);
    assert.equal(items.length, 3, 'the photos stay');
    assert.deepEqual(by(items, 'a'), nobody);
    absent(items, kid, '16+ viewer');
    assert.deepEqual(by(items, 'b'), { id: grown.id, name: grown.name, username: grown.username, avatarUrl: grown.avatar });
  });

  test('an under-16 member sees who posted only for other under-16s', async () => {
    const items = await media(kid2);
    assert.equal(items.length, 3);
    assert.equal(by(items, 'a').id, kid.id);
    assert.deepEqual(by(items, 'b'), nobody);
    assert.deepEqual(by(items, 'c'), nobody);
    for (const p of [grown, unknown]) absent(items, p, 'under-16 viewer');
  });

  test('without a date of birth, or in the pause after a change of age group, no under-16 is named', async () => {
    absent(await media(unknown), kid, 'viewer of unknown age');
    const items = await media(paused);
    for (const p of [kid, grown, unknown]) absent(items, p, 'paused viewer');
  });

  test('everyone sees their own posts as theirs', async () => {
    assert.equal(by(await media(kid), 'a').id, kid.id);
    assert.equal(by(await media(grown), 'b').id, grown.id);
    assert.equal(by(await media(unknown), 'c').id, unknown.id);
  });

  test('the people who run an approved community, and the team, see who posted what', async () => {
    for (const p of [lead, mod, team]) {
      const items = await media(p);
      assert.deepEqual([by(items, 'a').id, by(items, 'b').id, by(items, 'c').id], [kid.id, grown.id, unknown.id], p.username);
    }
  });

  test('Media and the chat name the same people to each viewer', async () => {
    for (const p of [kid2, grown2, unknown, paused, lead]) {
      const items = await media(p);
      const said = (await get(`/experience-chats/${chat}/messages`, p.token)).body.items as { attachments: string[]; author: { id: string } }[];
      for (const m of said.filter((x) => x.attachments?.length)) assert.equal(items.find((i) => i.url === m.attachments[0])!.author.id, m.author.id, p.username);
    }
  });

  test('in a member-made community the person who runs it sees only their own age group', async () => {
    const c = await prisma.community.create({ data: { slug: `p3-own-${stamp}`, name: `P3 own ${stamp}`, summary: 'Walks.', description: 'Walks.', status: 'PUBLISHED', official: false, createdById: grown.id, chatEnabled: true } });
    for (const p of [grown, kid]) await prisma.communityMember.create({ data: { communityId: c.id, userId: p.id, role: p === grown ? 'OWNER' : 'MEMBER', status: 'ACTIVE' } });
    const opened = await post('/experience-chats/open', grown.token, { subjectType: 'COMMUNITY', subjectId: c.id });
    await prisma.message.create({ data: { conversationId: opened.body.id, userId: kid.id, kind: 'IMAGE', body: 'Photo', attachments: JSON.stringify(['https://img.test/photo-a.jpg']) } });
    const r = await get(`/community/xp/communities/${c.slug}/media`, grown.token);
    assert.deepEqual(r.body.items[0].author, nobody);
  });

  test('signed-out visitors and people outside the community still get nothing', async () => {
    assert.equal((await get(`/community/xp/communities/${slug}/media`)).status, 401);
    assert.equal((await get(`/community/xp/communities/${slug}/media`, outsider.token)).status, 403);
  });
});
