import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hashPassword } from '../src/lib/passwords';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Private community access (audit item 3, HIGH): a group inside a community
 * never opens the community, removals stick, leaving keeps a mute, and
 * moderators cannot act on the owner or other moderators.
 */
let api: Api;
let admin = '';
const stamp = Date.now().toString(36).slice(-6);
const req = (method: string, path: string, token?: string, body?: unknown) => api.request(method, path, { token, body });
const groupBody = (name: string) => ({ name, summary: 'A group made by a regression test.', coverImage: '/media/gaming/gaming-hero.jpg', logoUrl: '/brand/refined/enhakkore-icon-192.png' });

let n = 0;
async function community(accessType: string, extra: Record<string, unknown> = {}) {
  n += 1;
  const slug = `r47-${accessType.toLowerCase()}-${stamp}-${n}`;
  return prisma.community.create({ data: { slug, name: `R47 ${accessType} ${stamp} ${n}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType, chatEnabled: true, ...extra } });
}
async function subGroup(parentId: string, accessType = 'FREE') {
  n += 1;
  return prisma.community.create({ data: { slug: `r47-sub-${stamp}-${n}`, name: `R47 sub ${stamp} ${n}`, kind: 'GROUP', parentId, status: 'PUBLISHED', accessType, chatEnabled: true } });
}
const membership = (communityId: string, userId: string) => prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } });
async function chatReason(communityId: string, token: string) {
  const r = await req('GET', `/experience-chats/subject?type=COMMUNITY&id=${communityId}`, token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { canOpen: boolean; reason: string | null };
}

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await api.close();
});

describe('creating a group never opens a closed community', () => {
  for (const accessType of ['PRIVATE', 'APPROVAL', 'PAID']) {
    test(`${accessType} parent: a non-member cannot create a group and gets no parent membership or chat`, async () => {
      const parent = await community(accessType, accessType === 'PRIVATE' ? { passwordHash: await hashPassword('secret-pass-1') } : {});
      const m = await api.register(`r47c${accessType.toLowerCase()}`);
      const r = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Sneaky ${accessType} ${stamp}`));
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.equal(r.body.error.code, 'join_parent_first');
      assert.equal(await membership(parent.id, m.id), null, 'no parent membership row');
      assert.equal(await prisma.community.count({ where: { parentId: parent.id, name: `Sneaky ${accessType} ${stamp}` } }), 0, 'no group was created');
      const chat = await chatReason(parent.id, m.token);
      assert.equal(chat.canOpen, false);
      assert.equal(chat.reason, 'NOT_JOINED');
    });
  }

  test('a PENDING requester in an APPROVAL community cannot create a group to skip approval', async () => {
    const parent = await community('APPROVAL');
    const m = await api.register('r47pend');
    const j = await req('POST', `/community/xp/communities/${parent.slug}/join`, m.token);
    assert.equal(j.body.status, 'PENDING');
    const r = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Skip ${stamp}`));
    assert.equal(r.status, 403);
    assert.equal((await membership(parent.id, m.id))?.status, 'PENDING');
  });

  test('an ACTIVE member of a PRIVATE community can still create a group in it', async () => {
    const parent = await community('PRIVATE');
    const m = await api.register('r47act');
    await prisma.communityMember.create({ data: { communityId: parent.id, userId: m.id, status: 'ACTIVE' } });
    const r = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Members ${stamp}`));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await membership(parent.id, m.id))?.status, 'ACTIVE');
  });

  test('FREE parent: creating a group still works and joins the community', async () => {
    const parent = await community('FREE');
    const m = await api.register('r47free');
    const r = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Open ${stamp}`));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: r.body.slug } });
    assert.equal((await membership(g.id, m.id))?.role, 'ADMIN');
    assert.equal((await membership(parent.id, m.id))?.status, 'ACTIVE');
    // Joining an existing group of a FREE community also still works.
    const o = await api.register('r47free2');
    const j = await req('POST', `/community/xp/communities/${g.slug}/join`, o.token);
    assert.equal(j.status, 200, JSON.stringify(j.body));
    assert.equal(j.body.status, 'ACTIVE');
    assert.equal((await membership(parent.id, o.id))?.status, 'ACTIVE');
  });
});

describe('joining an existing group under a closed community', () => {
  test('PRIVATE parent: joining its FREE group is refused on every join path and grants nothing', async () => {
    const parent = await community('PRIVATE', { passwordHash: await hashPassword('secret-pass-2') });
    const g = await subGroup(parent.id, 'FREE');
    const m = await api.register('r47join');
    for (const path of [`/community/xp/communities/${g.slug}/join`, `/community/communities/${g.slug}/join`, `/community/groups/${g.slug}/join`]) {
      const r = await req('POST', path, m.token, {});
      assert.equal(r.status, 403, `${path}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(await membership(parent.id, m.id), null);
    assert.equal(await membership(g.id, m.id), null);
    assert.equal((await chatReason(parent.id, m.token)).reason, 'NOT_JOINED');
  });

  test('a declined member cannot re-activate the community through one of its groups', async () => {
    const parent = await community('APPROVAL');
    const g = await subGroup(parent.id, 'FREE');
    const m = await api.register('r47decl');
    await prisma.communityMember.create({ data: { communityId: parent.id, userId: m.id, status: 'DECLINED' } });
    const join = await req('POST', `/community/xp/communities/${g.slug}/join`, m.token);
    assert.equal(join.status, 403);
    const create = await req('POST', `/community/xp/communities/${parent.slug}/groups`, m.token, groupBody(`Declined ${stamp}`));
    assert.equal(create.status, 403);
    assert.equal((await membership(parent.id, m.id))?.status, 'DECLINED');
    // Declined people do not let themselves back in directly either.
    const again = await req('POST', `/community/xp/communities/${parent.slug}/join`, m.token);
    assert.equal(again.status, 403);
    assert.equal((await membership(parent.id, m.id))?.status, 'DECLINED');
  });

  test('a group moderator adding someone does not grant the closed parent', async () => {
    const parent = await community('PRIVATE');
    const g = await subGroup(parent.id, 'FREE');
    const mod = await api.register('r47mod');
    const outsider = await api.register('r47out');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: mod.id, status: 'ACTIVE' }, { communityId: g.id, userId: mod.id, status: 'ACTIVE', role: 'ADMIN' }] });
    const outsiderUser = await prisma.user.update({ where: { id: outsider.id }, data: { username: `r47out${stamp}` } });
    const r = await req('POST', `/community/xp/communities/${g.slug}/add`, mod.token, { username: outsiderUser.username });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'join_parent_first');
    assert.equal(await membership(parent.id, outsider.id), null);
    assert.equal(await membership(g.id, outsider.id), null);
    // Enhakkore staff (authorised on the parent) can still add them.
    const staff = await req('POST', `/community/xp/communities/${g.slug}/add`, admin, { username: outsiderUser.username });
    assert.equal(staff.status, 201, JSON.stringify(staff.body));
    assert.equal((await membership(parent.id, outsider.id))?.status, 'ACTIVE');
  });
});

describe('removal sticks, leaving keeps moderation', () => {
  test('a removed member cannot rejoin by any path and is off the chat', async () => {
    const c = await community('FREE');
    const m = await api.register('r47rem');
    const j = await req('POST', `/community/xp/communities/${c.slug}/join`, m.token);
    assert.equal(j.body.status, 'ACTIVE');
    assert.equal((await chatReason(c.id, m.token)).canOpen, true);
    const removed = await req('POST', `/community/xp/communities/${c.slug}/roles`, admin, { userId: m.id, role: 'REMOVE' });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await membership(c.id, m.id))?.status, 'REMOVED', 'kept as a tombstone');
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: c.id } } });
    assert.ok((await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: conv.id, userId: m.id } } })).leftAt, 'left the chat');
    for (const path of [`/community/xp/communities/${c.slug}/join`, `/community/communities/${c.slug}/join`, `/community/groups/${c.slug}/join`]) {
      const r = await req('POST', path, m.token, {});
      assert.equal(r.status, 403, `${path}: ${JSON.stringify(r.body)}`);
    }
    // Leaving does not wipe the removal, and a group of the community does not let them back in.
    await req('POST', `/community/xp/communities/${c.slug}/leave`, m.token);
    await req('POST', `/community/communities/${c.slug}/leave`, m.token);
    assert.equal((await membership(c.id, m.id))?.status, 'REMOVED');
    const g = await subGroup(c.id, 'FREE');
    assert.equal((await req('POST', `/community/xp/communities/${g.slug}/join`, m.token)).status, 403);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/groups`, m.token, groupBody(`Back door ${stamp}`))).status, 403);
    assert.equal((await membership(c.id, m.id))?.status, 'REMOVED');
    assert.equal((await chatReason(c.id, m.token)).canOpen, true, 'former members keep read-only history');
    assert.equal((await chatReason(c.id, m.token)).reason, 'NOT_JOINED');
  });

  test('study group and control-centre removals keep a tombstone too', async () => {
    const c = await community('FREE', { kind: 'STUDY_GROUP' });
    const a = await api.register('r47sga');
    const m = await api.register('r47sgm');
    await prisma.communityMember.createMany({ data: [{ communityId: c.id, userId: a.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: c.id, userId: m.id, status: 'ACTIVE' }] });
    const r = await req('POST', `/community/study-groups/${c.slug}/members/${m.id}`, a.token, { action: 'remove' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await membership(c.id, m.id))?.status, 'REMOVED');
    assert.equal((await req('POST', `/community/groups/${c.slug}/join`, m.token, {})).status, 403);
    const m2 = await api.register('r47ccm');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: m2.id, status: 'ACTIVE' } });
    const cc = await req('POST', `/cc/communities/${c.id}/members/${m2.id}/role`, admin, { role: 'REMOVE' });
    assert.equal(cc.status, 200, JSON.stringify(cc.body));
    assert.equal((await membership(c.id, m2.id))?.status, 'REMOVED');
    assert.equal((await req('POST', `/community/communities/${c.slug}/join`, m2.token, {})).status, 403);
  });

  test('leaving and rejoining keeps a running mute', async () => {
    const c = await community('FREE');
    const m = await api.register('r47mute');
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/join`, m.token)).body.status, 'ACTIVE');
    const until = new Date(Date.now() + 6 * 3600_000);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: m.id } }, data: { mutedUntil: until } });
    await req('POST', `/community/xp/communities/${c.slug}/leave`, m.token);
    const left = await membership(c.id, m.id);
    assert.equal(left?.status, 'LEFT');
    const back = await req('POST', `/community/xp/communities/${c.slug}/join`, m.token);
    assert.equal(back.body.status, 'ACTIVE');
    assert.equal((await membership(c.id, m.id))?.mutedUntil?.getTime(), until.getTime(), 'mute survives leave + rejoin');
    // Same through the experiences leave/join.
    await req('POST', `/community/communities/${c.slug}/leave`, m.token);
    await req('POST', `/community/communities/${c.slug}/join`, m.token, {});
    assert.equal((await membership(c.id, m.id))?.mutedUntil?.getTime(), until.getTime());
    // Without a mute, leaving still deletes the row and rejoining works.
    const o = await api.register('r47plain');
    await req('POST', `/community/xp/communities/${c.slug}/join`, o.token);
    await req('POST', `/community/xp/communities/${c.slug}/leave`, o.token);
    assert.equal(await membership(c.id, o.id), null);
    assert.equal((await req('POST', `/community/xp/communities/${c.slug}/join`, o.token)).body.status, 'ACTIVE');
  });
});

describe('moderators cannot act on the owner or other moderators', () => {
  test('study group moderator cannot remove or mute the owner, the admin or another moderator', async () => {
    const c = await community('FREE', { kind: 'STUDY_GROUP' });
    const [owner, adm, mod, mod2, member] = await Promise.all(['r47own', 'r47adm', 'r47md1', 'r47md2', 'r47mem'].map((p) => api.register(p)));
    await prisma.communityMember.createMany({
      data: [
        { communityId: c.id, userId: owner.id, status: 'ACTIVE', role: 'OWNER' },
        { communityId: c.id, userId: adm.id, status: 'ACTIVE', role: 'ADMIN' },
        { communityId: c.id, userId: mod.id, status: 'ACTIVE', role: 'MODERATOR' },
        { communityId: c.id, userId: mod2.id, status: 'ACTIVE', role: 'MODERATOR' },
        { communityId: c.id, userId: member.id, status: 'ACTIVE', role: 'MEMBER' },
      ],
    });
    for (const target of [owner, adm, mod2]) {
      for (const action of ['remove', 'mute']) {
        const r = await req('POST', `/community/study-groups/${c.slug}/members/${target.id}`, mod.token, { action });
        assert.equal(r.status, 403, `${action} ${target.id}: ${JSON.stringify(r.body)}`);
      }
    }
    assert.equal((await membership(c.id, owner.id))?.status, 'ACTIVE');
    assert.equal((await membership(c.id, owner.id))?.mutedUntil, null);
    // The group admin cannot remove the owner either.
    assert.equal((await req('POST', `/community/study-groups/${c.slug}/members/${owner.id}`, adm.token, { action: 'remove' })).status, 403);
    // A moderator still mutes and removes an ordinary member.
    assert.equal((await req('POST', `/community/study-groups/${c.slug}/members/${member.id}`, mod.token, { action: 'mute' })).status, 200);
    assert.equal((await req('POST', `/community/study-groups/${c.slug}/members/${member.id}`, mod.token, { action: 'remove' })).status, 200);
    assert.equal((await membership(c.id, member.id))?.status, 'REMOVED');
  });

  test('community moderator cannot remove the owner or another moderator', async () => {
    const c = await community('FREE');
    const [owner, mod, mod2] = await Promise.all(['r47cown', 'r47cmd1', 'r47cmd2'].map((p) => api.register(p)));
    await prisma.communityMember.createMany({
      data: [
        { communityId: c.id, userId: owner.id, status: 'ACTIVE', role: 'OWNER' },
        { communityId: c.id, userId: mod.id, status: 'ACTIVE', role: 'MODERATOR' },
        { communityId: c.id, userId: mod2.id, status: 'ACTIVE', role: 'MODERATOR' },
      ],
    });
    for (const target of [owner, mod2]) {
      const r = await req('POST', `/community/xp/communities/${c.slug}/roles`, mod.token, { userId: target.id, role: 'REMOVE' });
      assert.equal(r.status, 403);
    }
    assert.equal((await membership(c.id, owner.id))?.status, 'ACTIVE');
    assert.equal((await membership(c.id, mod2.id))?.status, 'ACTIVE');
  });
});
