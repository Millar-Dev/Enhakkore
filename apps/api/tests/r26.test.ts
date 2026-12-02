import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { GLOBAL_COURSES, GLOBAL_ENTERTAINMENT, TZ_COURSE_SECTORS, courseKey, globalKey, slugify } from '@enhakkore/shared';
import { resetGamingMembersCache } from '../src/services/gamingUnlock';
import { runGlobalCommunitiesOnce } from '../src/services/globalCommunities';
import { getSettings, saveSettingsGroup } from '../src/services/settings';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R26: worldwide communities, course communities, communities-first gaming, friends from member lists. */
let api: Api;
let admin: string;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  for (let i = 0; i < 40; i++) if ((await runGlobalCommunitiesOnce(40)).remaining === 0) break;
});
after(async () => {
  await saveSettingsGroup('gaming', { ...(await getSettings()).gaming, competitionsUnlockMembers: 10000 });
  await api.close();
});

describe('R26 worldwide and course communities', () => {
  test('one worldwide community per game, with its groups, and running again adds nothing', async () => {
    const games = await prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED', OR: [{ gameConfig: null }, { gameConfig: { enabled: true } }] } });
    assert.ok(games.length > 0);
    for (const g of games) {
      const rows = await prisma.community.findMany({ where: { categoryId: g.id, defaultKey: globalKey('GAME', g.slug) } });
      assert.equal(rows.length, 1, g.name);
      assert.equal(rows[0]!.scope, 'GLOBAL');
      assert.equal(rows[0]!.countryId, null);
      assert.ok((await prisma.community.count({ where: { parentId: rows[0]!.id, kind: 'GROUP' } })) >= 5);
    }
    const again = await runGlobalCommunitiesOnce(40);
    assert.equal(again.created, 0);
    assert.equal(again.groups, 0);
  });

  test('Learning & Skills has Health Courses and Business Courses, one worldwide community per course and no groups', async () => {
    for (const field of GLOBAL_COURSES) {
      const cat = await prisma.category.findFirst({ where: { slug: slugify(field.category) } });
      assert.ok(cat, field.category);
      for (const course of field.courses) {
        const c = await prisma.community.findUnique({ where: { defaultKey: globalKey('COURSE', slugify(course)) }, include: { _count: { select: { groups: true, members: true } } } });
        assert.ok(c, course);
        assert.equal(c!.categoryId, cat!.id);
        assert.equal(c!.scope, 'GLOBAL');
        assert.equal(c!._count.groups, 0);
        assert.ok(c!._count.members <= 1);
      }
    }
  });

  test('entertainment has one worldwide community per main category, including Swahili entertainment, with no invented members', async () => {
    for (const spec of GLOBAL_ENTERTAINMENT) {
      const c = await prisma.community.findUnique({ where: { defaultKey: globalKey('ENT', spec.key) }, include: { _count: { select: { groups: true, members: true } } } });
      assert.ok(c, spec.name);
      assert.equal(c!._count.groups, spec.groups.length);
      assert.ok(c!._count.members <= 1, 'only the Enhakkore account');
    }
    const swahili = await prisma.community.findUnique({ where: { defaultKey: globalKey('ENT', 'swahili') } });
    assert.match(swahili!.name, /Swahili/);
    const list = await api.request('GET', '/public/xp/communities?section=ENTERTAINMENT&country=TZ');
    assert.equal(list.status, 200);
    const names = list.body.items.map((c: { name: string }) => c.name);
    assert.ok(names.includes('Anime & Manga') && names.includes('TV Series'), 'worldwide ones show in every country');
    assert.ok(!names.some((n: string) => / Community$/.test(n) && /Free Fire|eFootball|PUBG/.test(n)), 'game communities stay in the Gaming Hub');
  });

  test('Tanzanian course communities by sector, with the college list', async () => {
    const total = TZ_COURSE_SECTORS.reduce((n, s) => n + s.courses.length, 0);
    assert.equal(await prisma.community.count({ where: { defaultKey: { startsWith: 'COURSE:TZ:' }, kind: 'COMMUNITY' } }), total);
    const r = await api.request('GET', '/public/xp/courses');
    assert.equal(r.status, 200);
    assert.equal(r.body.sectors[0].label, TZ_COURSE_SECTORS[0]!.label);
    assert.ok(r.body.institutions.some((i: { short: string }) => i.short === 'UDSM'));
    const search = await api.request('GET', '/public/xp/courses?q=Nursing');
    assert.equal(search.body.sectors.length, 1);
  });

  test('a student creates a group for their college inside a course community', async () => {
    const course = await prisma.community.findUniqueOrThrow({ where: { defaultKey: courseKey('Nursing & Midwifery') } });
    const student = await api.register('r26student');
    const groupName = `UDSM Nursing ${Date.now()}`;
    const made = await api.request('POST', `/community/xp/communities/${course.slug}/groups`, { token: student.token, body: { name: groupName, summary: 'First-year nursing students at UDSM.', institution: 'University of Dar es Salaam', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const group = await prisma.community.findFirstOrThrow({ where: { parentId: course.id, name: groupName } });
    assert.equal(group.institution, 'University of Dar es Salaam');
    assert.equal(group.course, 'Nursing & Midwifery');
    const detail = await api.request('GET', `/public/xp/communities/${course.slug}`);
    assert.ok(detail.body.groups.some((g: { institution: string | null }) => g.institution === 'University of Dar es Salaam'));
  });
});

describe('R26 Gaming Hub: communities first', () => {
  test('tournaments stay closed to members until the gaming communities reach the threshold', async () => {
    await saveSettingsGroup('gaming', { ...(await getSettings()).gaming, competitionsUnlockMembers: 10000 });
    resetGamingMembersCache();
    const hub = await api.request('GET', '/public/gaming/hub');
    assert.equal(hub.status, 200);
    assert.equal(hub.body.unlock.unlocked, false);
    assert.equal(hub.body.unlock.threshold, 10000);
    assert.ok(hub.body.communities.length > 0);
    assert.ok(hub.body.communities.every((c: { slug: string }) => c.slug), 'main communities only');
    const member = await api.register('r26gamer');
    const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME' } });
    const body = { title: 'R26 Cup', gameId: game.id, kind: 'ONLINE', format: 'SINGLE_ELIMINATION', teamSize: 1, startsAt: new Date(Date.now() + 7 * 86400_000).toISOString(), timezone: 'Africa/Dar_es_Salaam', slots: 8 };
    const refused = await api.request('POST', '/gaming/tournaments', { token: member.token, body });
    assert.equal(refused.status, 403);
    assert.match(refused.body.error?.message ?? refused.body.message ?? JSON.stringify(refused.body), /10,000 members/);

    // A member joining a game community counts (the Enhakkore account does not).
    const efc = await prisma.community.findFirstOrThrow({ where: { defaultKey: { startsWith: 'GLOBAL:GAME:' } } });
    const join = await api.request('POST', `/community/xp/communities/${efc.slug}/join`, { token: member.token });
    assert.ok([200, 201].includes(join.status), JSON.stringify(join.body));
    await saveSettingsGroup('gaming', { ...(await getSettings()).gaming, competitionsUnlockMembers: 1 });
    resetGamingMembersCache();
    const open = await api.request('GET', '/public/gaming/hub');
    assert.equal(open.body.unlock.unlocked, true);
    assert.ok(open.body.unlock.members >= 1);
  });

  test('the communities list filters by genre and puts Enhakkore’s worldwide communities first', async () => {
    const r = await api.request('GET', '/public/gaming/communities');
    assert.equal(r.status, 200);
    assert.ok(r.body.items[0]?.official, JSON.stringify(r.body.items.slice(0, 3)));
    assert.ok(Array.isArray(r.body.genres));
    const genre = r.body.genres[0];
    if (genre) {
      const g = await api.request('GET', `/public/gaming/communities?genre=${encodeURIComponent(genre)}`);
      assert.ok(g.body.items.every((c: { game: { group: string } }) => c.game.group === genre));
    }
  });
});

describe('R26 friends from member lists', () => {
  test('a friend request from a community, once accepted, puts both in each other’s Messages', async () => {
    const a = await api.register('r26friendA');
    const b = await api.register('r26friendB');
    const sent = await api.request('POST', '/social/friends', { token: a.token, body: { userId: b.id, context: 'meeting in Movies' } });
    assert.equal(sent.status, 201);
    const note = await prisma.notification.findFirst({ where: { userId: b.id, type: 'FRIEND_REQUEST' }, orderBy: { createdAt: 'desc' } });
    assert.equal(note?.link, '/chats?tab=requests');
    const summary = await api.request('GET', '/messages/summary', { token: b.token });
    assert.equal(summary.body.friendRequests, 1);
    const incoming = await api.request('GET', '/social/friends', { token: b.token });
    const req = incoming.body.incoming.find((x: { member: { id: string } }) => x.member.id === a.id);
    assert.ok(req);
    const ok = await api.request('POST', `/social/friends/${req.id}/respond`, { token: b.token, body: { accept: true } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.conversationId, 'accepting opens the friends’ chat');
    const chat = await prisma.conversation.findUniqueOrThrow({ where: { id: ok.body.conversationId }, include: { members: true } });
    assert.deepEqual(chat.members.map((m) => m.userId).sort(), [a.id, b.id].sort());
    assert.equal((await api.request('GET', '/messages/summary', { token: b.token })).body.friendRequests, 0);
    for (const who of [a, b]) {
      const inbox = await api.request('GET', '/messages?box=all', { token: who.token });
      assert.equal(inbox.status, 200);
      const other = who === a ? b.id : a.id;
      assert.ok(inbox.body.items.some((i: { member: { id: string } }) => i.member.id === other), 'friend appears in Messages');
    }
  });
});

describe('Friend request declined', () => {
  test('✗ removes the request from Requests and opens no chat', async () => {
    const a = await api.register('r33declA');
    const b = await api.register('r33declB');
    const sent = await api.request('POST', '/social/friends', { token: a.token, body: { userId: b.id } });
    const no = await api.request('POST', `/social/friends/${sent.body.id}/respond`, { token: b.token, body: { accept: false } });
    assert.equal(no.status, 200);
    assert.equal(no.body.conversationId, null);
    const incoming = await api.request('GET', '/social/friends', { token: b.token });
    assert.ok(!incoming.body.incoming.some((x: { member: { id: string } }) => x.member.id === a.id));
    assert.equal((await api.request('GET', '/messages/summary', { token: b.token })).body.friendRequests, 0);
  });
});

describe('R26 onboarding interests', () => {
  test('interest tiles get real community photos when there are some, and nothing else', async () => {
    const movies = await prisma.community.findUniqueOrThrow({ where: { defaultKey: globalKey('ENT', 'movies') } });
    await prisma.community.update({ where: { id: movies.id }, data: { coverImage: 'https://upload.wikimedia.org/test/movies.jpg' } });
    const r = await api.request('GET', '/public/xp/interest-covers');
    assert.equal(r.status, 200);
    assert.equal(typeof r.body.covers, 'object');
    assert.ok(Object.values(r.body.covers).every((u) => typeof u === 'string'));
    void admin;
  });
});
