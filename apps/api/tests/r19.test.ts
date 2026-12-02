import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setOsmFetch } from '../src/services/osm';
import { runDefaultCommunitiesOnce, groupPlaces } from '../src/services/defaultCommunities';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R19 Experiences: communities with groups inside, Enhakkore-owned default
 * communities, activities only from groups, roles under the Super Admin,
 * suggestions, clubs and leagues, and Social & Nightlife with RSVP and chat.
 */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36).slice(-5);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

before(async () => {
  // Photo searches answer with one free photo.
  setOsmFetch(async () => json({ query: { pages: { 1: { title: 'File:Football in Tanzania.jpg', imageinfo: [{ url: 'https://upload.wikimedia.org/a.jpg', thumburl: 'https://upload.wikimedia.org/thumb/a.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'A Photographer' } } }] } } } }));
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setOsmFetch(null);
  await api.close();
});

const req = (method: string, path: string, token?: string, body?: unknown) => api.request(method, path, { token, body });

describe('default communities', () => {
  test('national communities per country, owned by the Enhakkore account, with a group per region; nothing invented', async () => {
    for (let i = 0; i < 20; i++) if ((await runDefaultCommunitiesOnce(10)).remaining === 0) break;
    const football = await prisma.community.findUniqueOrThrow({ where: { defaultKey: 'SPORTS:football:TZ' }, include: { category: true, _count: { select: { groups: { where: { defaultKey: { contains: ':region:' } } }, members: true } } } });
    assert.equal(football.name, 'Football Tanzania');
    assert.equal(football.kind, 'COMMUNITY');
    assert.equal(football.official, true);
    assert.equal(football.category?.experienceSection, 'SPORTS');
    assert.equal(football._count.groups, groupPlaces('TZ').length);
    assert.equal(await prisma.communityMember.count({ where: { community: { defaultKey: { startsWith: 'SPORTS:cycling:RW' } } } }), 0, 'no invented members');
    assert.match(football.coverCredit ?? '', /A Photographer/);
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: football.createdById! } });
    assert.equal(owner.role, 'ADMIN');
    const movies = await prisma.community.findUniqueOrThrow({ where: { defaultKey: 'ENTERTAINMENT:movies:NG' }, include: { groups: { take: 50 } } });
    assert.equal(movies.name, 'Movies Nigeria');
    assert.ok(movies.groups.some((g) => g.name === 'Lagos Movies'));
    assert.ok(movies.groups.every((g) => g.parentId === movies.id && g.kind === 'GROUP'));
    // Running again creates nothing twice.
    const count = await prisma.community.count({ where: { defaultKey: { not: null } } });
    await runDefaultCommunitiesOnce(10);
    assert.equal(await prisma.community.count({ where: { defaultKey: { not: null } } }), count);
  });

  test('communities are listed by category and country; groups are not listed as communities', async () => {
    const r = await req('GET', '/public/xp/communities?section=SPORTS&country=TZ');
    const names = r.body.items.map((c: { name: string }) => c.name);
    assert.ok(names.includes('Football Tanzania') && names.includes('Running & Jogging Tanzania'));
    assert.ok(!names.some((n: string) => /^Arusha /.test(n)), 'groups stay inside their community');
    assert.ok(!names.includes('Football Kenya'), 'country filter');
    const detail = await req('GET', '/public/xp/communities/football-tanzania');
    assert.ok(detail.body.groups.some((g: { name: string }) => g.name === 'Arusha Football'));
  });
});

describe('groups, activities and roles', () => {
  let member: { token: string; id: string };
  let other: { token: string; id: string };
  test('any member creates a group inside a community and becomes its admin; it inherits sport and country', async () => {
    member = await api.register(`grp${stamp}`);
    other = await api.register(`grq${stamp}`);
    const r = await req('POST', '/community/xp/communities/football-tanzania/groups', member.token, { name: `Mbezi Sunday Football ${stamp}`, summary: 'Friendly Sunday games for everyone in Mbezi.', city: 'Dar es Salaam', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: r.body.slug }, include: { parent: true, members: true } });
    assert.equal(g.kind, 'GROUP');
    assert.equal(g.parent?.slug, 'football-tanzania');
    assert.equal(g.categoryId, g.parent?.categoryId);
    assert.equal(g.countryId, g.parent?.countryId);
    assert.equal(g.members.find((m) => m.userId === member.id)?.role, 'ADMIN');
    const dup = await req('POST', '/community/xp/communities/football-tanzania/groups', other.token, { name: `Mbezi Sunday Football ${stamp}`, summary: 'Same name, different person.', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' });
    assert.equal(dup.status, 409);
    const notMain = await req('POST', `/community/xp/communities/${r.body.slug}/groups`, other.token, { name: 'Nested group', summary: 'Groups cannot have groups.', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' });
    assert.equal(notMain.status, 404);
  });

  test('activities only come from a group the member belongs to, and inherit everything from it', async () => {
    const group = await prisma.community.findFirstOrThrow({ where: { name: `Mbezi Sunday Football ${stamp}` } });
    const body = { title: `Sunday 5-a-side ${stamp}`, description: 'Bring water and boots. All levels welcome.', startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), meetingPoint: 'Mbezi Beach grounds', capacity: 20 };
    const outsider = await req('POST', `/community/xp/groups/${group.slug}/activities`, other.token, body);
    assert.equal(outsider.status, 403);
    assert.equal(outsider.body.error.code, 'join_group_first');
    const onCommunity = await req('POST', '/community/xp/groups/football-tanzania/activities', member.token, body);
    assert.equal(onCommunity.status, 422, 'a main community is not a group');
    const ok = await req('POST', `/community/xp/groups/${group.slug}/activities`, member.token, body);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const a = await prisma.activity.findUniqueOrThrow({ where: { slug: ok.body.slug } });
    assert.equal(a.communityId, group.id);
    assert.equal(a.categoryId, group.categoryId);
    assert.equal(a.countryId, group.countryId);
    assert.equal(a.organiserUserId, member.id);
    assert.equal(a.chatEnabled, false, 'no separate activity chat: the group chat is used');
    assert.equal(a.status, 'PUBLISHED');
    // Not a member of the group just because they organised an activity elsewhere, and vice versa.
    assert.equal(await prisma.communityMember.count({ where: { communityId: group.id, userId: other.id } }), 0);
  });

  test('roles: only Enhakkore appoints community admins; group admins appoint moderators; staff override group admins', async () => {
    const group = await prisma.community.findFirstOrThrow({ where: { name: `Mbezi Sunday Football ${stamp}` } });
    const main = await prisma.community.findUniqueOrThrow({ where: { slug: 'football-tanzania' } });
    await req('POST', `/community/xp/communities/${group.slug}/join`, other.token);
    await req('POST', '/community/xp/communities/football-tanzania/join', other.token);
    assert.equal((await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: main.id, userId: other.id } } }))?.status, 'ACTIVE');
    // A group admin cannot make anyone a community admin.
    const notAllowed = await req('POST', '/community/xp/communities/football-tanzania/roles', member.token, { userId: other.id, role: 'ADMIN' });
    assert.equal(notAllowed.status, 403, 'a group admin is only a member of the community');
    const asMember = await req('POST', '/community/xp/communities/football-tanzania/roles', other.token, { userId: other.id, role: 'ADMIN' });
    assert.equal(asMember.status, 403);
    // The group admin makes a moderator; cannot make a second admin.
    assert.equal((await req('POST', `/community/xp/communities/${group.slug}/roles`, member.token, { userId: other.id, role: 'MODERATOR' })).status, 200);
    assert.equal((await req('POST', `/community/xp/communities/${group.slug}/roles`, member.token, { userId: other.id, role: 'ADMIN' })).status, 403);
    // The Super Admin appoints a community admin and can remove the group's admin.
    assert.equal((await req('POST', '/community/xp/communities/football-tanzania/roles', admin, { userId: other.id, role: 'ADMIN' })).status, 200);
    assert.equal((await req('POST', `/community/xp/communities/${group.slug}/roles`, admin, { userId: member.id, role: 'MEMBER' })).status, 200);
    assert.equal((await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: group.id, userId: member.id } } }))?.role, 'MEMBER');
    // The community admin now oversees groups inside it.
    assert.equal((await req('POST', `/community/xp/communities/${group.slug}/roles`, other.token, { userId: member.id, role: 'ADMIN' })).status, 200);
    const log = await prisma.auditLog.count({ where: { action: 'COMMUNITY_ROLE', entityId: { in: [group.id, main.id] } } });
    assert.ok(log >= 4, 'every role change is audited');
  });

  test('joining a community puts it in Chats; announcements reach members while chat is closed', async () => {
    const r = await req('POST', '/community/xp/communities/football-tanzania/announcements', admin, { title: `National Running Weekend ${stamp}`, body: 'Join fellow players across Tanzania.' });
    assert.equal(r.status, 201);
    const chats = await req('GET', '/experience-chats', other.token);
    const row = chats.body.items.find((i: { title: string }) => i.title === 'Football Tanzania');
    assert.ok(row, 'the community is in the member’s Chats');
    assert.match(row.lastMessage.body, new RegExp(`National Running Weekend ${stamp}`));
  });
});

describe('suggestions', () => {
  test('a suggestion goes to the team, duplicates are caught, and only an accepted one creates a community', async () => {
    const m = await api.register(`sug${stamp}`);
    const body = { section: 'SPORTS', interest: 'Rugby', name: `Rugby Rwanda ${stamp}`, countryCode: 'RW', reason: 'Many of us play rugby in Kigali every weekend.' };
    const r = await req('POST', '/community/xp/suggestions', m.token, body);
    assert.equal(r.status, 201);
    assert.equal(await prisma.community.count({ where: { name: `Rugby Rwanda ${stamp}` } }), 0, 'no community yet');
    assert.equal((await req('POST', '/community/xp/suggestions', m.token, body)).status, 409);
    const exists = await req('POST', '/community/xp/suggestions', m.token, { ...body, name: 'Football Tanzania', countryCode: 'TZ' });
    assert.equal(exists.status, 409);
    assert.equal(exists.body.error.code, 'community_exists');
    const list = await req('GET', '/cc/xp/suggestions?status=PENDING', admin);
    const s = list.body.items.find((x: { name: string }) => x.name === body.name);
    assert.ok(s);
    assert.equal((await req('GET', '/cc/xp/suggestions', m.token)).status, 403);
    const accepted = await req('POST', `/cc/xp/suggestions/${s.id}`, admin, { decision: 'ACCEPT' });
    assert.equal(accepted.status, 200);
    const c = await prisma.community.findUniqueOrThrow({ where: { id: accepted.body.communityId } });
    assert.equal(c.official, true);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: c.createdById! } })).role, 'ADMIN');
  });
});

describe('teams & clubs', () => {
  test('only verified, published clubs are listed; league filters work; supporters get a worldwide community with country groups', async () => {
    const draft = await req('POST', '/cc/xp/clubs', admin, { name: `Unverified FC ${stamp}`, countryCode: 'TZ', status: 'PUBLISHED', verified: false, leagues: ['tanzania-premier-league'] });
    const good = await req('POST', '/cc/xp/clubs', admin, { name: `Verified United ${stamp}`, countryCode: 'GB', status: 'PUBLISHED', verified: true, leagues: ['premier-league'] });
    assert.equal(good.status, 201);
    const epl = await req('GET', '/public/xp/clubs?league=premier-league');
    assert.ok(epl.body.items.some((c: { name: string }) => c.name === `Verified United ${stamp}`));
    const tz = await req('GET', '/public/xp/clubs?league=tanzania-premier-league');
    assert.ok(!tz.body.items.some((c: { name: string }) => c.name === `Unverified FC ${stamp}`), 'unverified clubs are not listed');
    assert.equal((await req('POST', '/cc/xp/clubs', (await api.register(`clb${stamp}`)).token, { name: 'Nope FC' })).status, 403);
    const sup = await req('POST', `/cc/xp/clubs/${good.body.id}/supporters`, admin, { countries: ['TZ', 'KE'] });
    assert.equal(sup.body.created, 2);
    const main = await prisma.community.findFirstOrThrow({ where: { slug: sup.body.slug }, include: { groups: true } });
    assert.equal(main.scope, 'GLOBAL');
    assert.deepEqual(main.groups.map((g) => g.name).sort(), [`Kenya Verified United ${stamp} Fans`, `Tanzania Verified United ${stamp} Fans`]);
    assert.ok(draft.status === 201);
  });
});

describe('social & nightlife', () => {
  let host: { token: string; id: string };
  let guest: { token: string; id: string };
  let third: { token: string; id: string };
  let categoryId = '';
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  before(async () => {
    host = await api.register(`hst${stamp}`);
    guest = await api.register(`gst${stamp}`);
    third = await api.register(`thd${stamp}`);
    categoryId = (await prisma.category.findFirstOrThrow({ where: { name: 'House Parties', experienceSection: 'NIGHTLIFE' } })).id;
  });
  const base = () => ({ title: `Rooftop Vibes ${stamp}`, description: 'Good music, good people and the right vibes.', categoryId, startsAt: future(5), countryCode: 'TZ', city: 'Dar es Salaam', area: 'Masaki', address: '12 Private Road, Masaki', capacity: 2, ageRestriction: '18+', photos: ['/uploads/a.jpg', '/uploads/b.jpg', '/uploads/c.jpg'], coverIndex: 1, chatEnabled: true });

  test('publishes at once (no approval), up to three photos, the chosen cover first', async () => {
    const tooMany = await req('POST', '/community/xp/gatherings', host.token, { ...base(), photos: ['/1.jpg', '/2.jpg', '/3.jpg', '/4.jpg'] });
    assert.equal(tooMany.status, 422);
    const r = await req('POST', '/community/xp/gatherings', host.token, base());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const page = await req('GET', `/public/xp/gatherings/${r.body.slug}`);
    assert.equal(page.body.gathering.status, 'PUBLISHED');
    assert.equal(page.body.gathering.cover, '/uploads/b.jpg');
    assert.equal(page.body.gathering.photos.length, 3);
    const list = await req('GET', '/public/xp/sections/NIGHTLIFE');
    assert.ok(list.body.upcoming.some((c: { title: string }) => c.title === `Rooftop Vibes ${stamp}`));
  });

  test('Going / Maybe / Can’t go: one answer each, only Going counts, capacity holds with a waiting list', async () => {
    const slug = (await prisma.gathering.findFirstOrThrow({ where: { title: `Rooftop Vibes ${stamp}` } })).slug;
    // Capacity 2: the host + one guest.
    assert.equal((await req('POST', `/community/xp/gatherings/${slug}/rsvp`, guest.token, { status: 'GOING' })).body.status, 'GOING');
    assert.equal((await req('POST', `/community/xp/gatherings/${slug}/rsvp`, third.token, { status: 'GOING' })).body.status, 'WAITLIST');
    assert.equal((await req('POST', `/community/xp/gatherings/${slug}/rsvp`, guest.token, { status: 'MAYBE' })).body.status, 'MAYBE');
    // The freed place goes to the waiting list.
    assert.equal((await prisma.gatheringRsvp.findFirstOrThrow({ where: { userId: third.id, gathering: { slug } } })).status, 'GOING');
    const page = await req('GET', `/public/xp/gatherings/${slug}`);
    assert.equal(page.body.counts.going, 2);
    assert.equal(page.body.counts.maybe, 1);
    assert.equal(await prisma.gatheringRsvp.count({ where: { gathering: { slug }, userId: guest.id } }), 1, 'no duplicate answers');
  });

  test('chat opens the existing Messages conversation for Going guests only, and is reused', async () => {
    const g = await prisma.gathering.findFirstOrThrow({ where: { title: `Rooftop Vibes ${stamp}` } });
    const a = await req('POST', '/experience-chats/open', third.token, { subjectType: 'GATHERING', subjectId: g.id });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const b = await req('POST', '/experience-chats/open', host.token, { subjectType: 'GATHERING', subjectId: g.id });
    assert.equal(a.body.id ?? a.body.conversationId, b.body.id ?? b.body.conversationId, 'one conversation');
    assert.equal(await prisma.conversation.count({ where: { subjectType: 'GATHERING', subjectId: g.id } }), 1);
    assert.equal((await req('POST', '/experience-chats/open', guest.token, { subjectType: 'GATHERING', subjectId: g.id })).status, 403, 'Maybe is not on the guest list');
    // Turned off by the host: no chat.
    await req('PATCH', `/community/xp/gatherings/${g.slug}`, host.token, { chatEnabled: false });
    assert.equal((await req('POST', '/experience-chats/open', third.token, { subjectType: 'GATHERING', subjectId: g.id })).status, 403);
  });

  test('private: not listed, link only, the address is shown only to approved guests', async () => {
    const r = await req('POST', '/community/xp/gatherings', host.token, { ...base(), title: `Secret Garden ${stamp}`, visibility: 'PRIVATE', capacity: 10 });
    const slug = r.body.slug;
    const code = r.body.shareCode;
    const list = await req('GET', '/public/xp/sections/NIGHTLIFE');
    assert.ok(!list.body.upcoming.some((c: { title: string }) => c.title === `Secret Garden ${stamp}`));
    assert.equal((await req('GET', `/public/xp/gatherings/${slug}`, guest.token)).status, 404, 'needs the link');
    const withLink = await req('GET', `/public/xp/gatherings/${slug}?code=${code}`, guest.token);
    assert.equal(withLink.body.gathering.address, null);
    assert.equal(withLink.body.gathering.addressHidden, true);
    const asked = await req('POST', `/community/xp/gatherings/${slug}/rsvp`, guest.token, { status: 'GOING', code });
    assert.equal(asked.body.status, 'REQUESTED');
    assert.equal((await req('POST', `/community/xp/gatherings/${slug}/guests/${guest.id}`, third.token, { approve: true })).status, 403, 'only the host approves');
    await req('POST', `/community/xp/gatherings/${slug}/guests/${guest.id}`, host.token, { approve: true });
    const approved = await req('GET', `/public/xp/gatherings/${slug}`, guest.token);
    assert.equal(approved.body.gathering.address, '12 Private Road, Masaki');
  });

  test('reports reach moderators, who can hide a listing; the public then cannot see it', async () => {
    const g = await prisma.gathering.findFirstOrThrow({ where: { title: `Rooftop Vibes ${stamp}` } });
    assert.equal((await req('POST', `/community/xp/gatherings/${g.slug}/report`, guest.token, { about: 'LISTING', reason: 'Misleading' })).status, 201);
    const mod = await req('GET', '/cc/xp/gatherings', admin);
    assert.ok(mod.body.items.find((x: { slug: string; reports: number }) => x.slug === g.slug && x.reports >= 1));
    assert.equal((await req('POST', `/cc/xp/gatherings/${g.slug}/moderate`, guest.token, { status: 'HIDDEN' })).status, 403);
    await req('POST', `/cc/xp/gatherings/${g.slug}/moderate`, admin, { status: 'HIDDEN', note: 'Under review' });
    assert.equal((await req('GET', `/public/xp/gatherings/${g.slug}`)).status, 404);
  });
});
