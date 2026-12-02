import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { ensureOwnerEverywhere, setOwnerVisible } from '../src/services/ownerPresence';
import { outsideLink, uploadedFile } from '../src/services/safety';
import { prisma, startApi, type Api } from './helpers';

/**
 * R31: the website owner owns every community and can be invisible there;
 * outside links are not allowed in community and group chats; chat files
 * must be uploaded through Enhakkore; anyone can be found by name worldwide.
 */
let api: Api;
let admin = '';
let ownerId = '';
let slug = '';
let communityId = '';
const stamp = Date.now().toString(36).slice(-5);

before(async () => {
  api = await startApi();
  // A real (not sample) owner account, as on the live site.
  const email = `r31-owner-${stamp}@test.local`;
  const password = 'R31-owner-pass!';
  ownerId = (await prisma.user.create({ data: { name: 'Amani Owner', email, role: 'ADMIN', isDemo: false, passwordHash: await bcrypt.hash(password, 10) } })).id;
  admin = await api.login(email, password);
  const someone = await api.register('r31creator');
  const c = await prisma.community.create({
    data: { slug: `r31-community-${stamp}`, name: `R31 Community ${stamp}`, summary: 'A community for the R31 tests.', kind: 'COMMUNITY', status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', members: { create: { userId: someone.id, role: 'OWNER', status: 'ACTIVE' } } },
  });
  slug = c.slug;
  communityId = c.id;
});
after(async () => {
  await setOwnerVisible(false);
  await api.close();
});

describe('R31 safety helpers', () => {
  test('outside links are found; Enhakkore links and in-app paths are fine', () => {
    assert.ok(outsideLink('join here https://bad.example.ru/x'));
    assert.ok(outsideLink('see www.something.com'));
    assert.ok(outsideLink('go to freestuff.xyz now'));
    assert.equal(outsideLink('meet at 6pm, see /activities/morning-run'), null);
    assert.equal(outsideLink('https://theenhakkore.com/activities/run'), null);
    assert.equal(outsideLink('Thanks... see you soon.'), null);
  });
  test('chat files must come from Enhakkore uploads', () => {
    assert.equal(uploadedFile('https://res.cloudinary.com/x/image/upload/a.jpg'), true);
    assert.equal(uploadedFile('https://api.local:4000/uploads/a.webp', 'api.local:4000'), true);
    assert.equal(uploadedFile('https://evil.example.org/uploads/a.webp', 'api.local:4000'), false);
    assert.equal(uploadedFile('javascript:alert(1)'), false);
  });
});

describe('R31 the owner in every community', () => {
  test('bootstrap makes the owner the OWNER of every community; the previous owner becomes an admin', async () => {
    await ensureOwnerEverywhere();
    const rows = await prisma.communityMember.findMany({ where: { communityId } });
    assert.equal(rows.find((r) => r.userId === ownerId)?.role, 'OWNER');
    assert.ok(rows.some((r) => r.userId !== ownerId && r.role === 'ADMIN'));
  });

  test('invisible: members do not see the owner in the team, member list or chat; visible: they do', async () => {
    await setOwnerVisible(false);
    const member = await api.register('r31member');
    const joined = await api.request('POST', `/community/xp/communities/${slug}/join`, { token: member.token, body: {} });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));

    const detail = await api.request('GET', `/public/xp/communities/${slug}`, { token: member.token });
    assert.ok(!detail.body.team.some((t: { id: string }) => t.id === ownerId));
    const people = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: member.token });
    assert.ok(!people.body.items.some((p: { id: string }) => p.id === ownerId));

    const chat = await api.request('POST', '/experience-chats/open', { token: admin, body: { subjectType: 'COMMUNITY', subjectId: communityId } });
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
    const said = await api.request('POST', `/experience-chats/${chat.body.id}/messages`, { token: admin, body: { body: 'Welcome everyone' } });
    assert.equal(said.status, 201, JSON.stringify(said.body));
    assert.equal(said.body.author.name, 'Enhakkore');
    const seen = await api.request('GET', `/experience-chats/${chat.body.id}`, { token: member.token });
    assert.ok(!seen.body.adminIds.includes(ownerId));

    const owner = await api.request('GET', '/cc/xp/owner-presence', { token: admin });
    assert.equal(owner.body.visible, false);
    assert.equal((await api.request('POST', '/cc/xp/owner-presence', { token: member.token, body: { visible: true } })).status, 403);
    const on = await api.request('POST', '/cc/xp/owner-presence', { token: admin, body: { visible: true } });
    assert.equal(on.body.visible, true);
    const again = await api.request('GET', `/public/xp/communities/${slug}`, { token: member.token });
    assert.ok(again.body.team.some((t: { id: string; role: string }) => t.id === ownerId && t.role === 'OWNER'));
    const named = await api.request('GET', `/experience-chats/${chat.body.id}/messages`, { token: member.token });
    assert.notEqual(named.body.items.at(-1).author.name, 'Enhakkore');
    await setOwnerVisible(false);
  });

  test('outside links are refused in community chats, files from other sites too', async () => {
    const member = await api.register('r31linker');
    await api.request('POST', `/community/xp/communities/${slug}/join`, { token: member.token, body: {} });
    const chat = await api.request('POST', '/experience-chats/open', { token: member.token, body: { subjectType: 'COMMUNITY', subjectId: communityId } });
    const link = await api.request('POST', `/experience-chats/${chat.body.id}/messages`, { token: member.token, body: { body: 'free money at win-big.xyz' } });
    assert.equal(link.status, 422);
    assert.equal((link.body as { error?: { code?: string }; code?: string }).error?.code ?? (link.body as { code?: string }).code, 'link_blocked');
    const pic = await api.request('POST', `/experience-chats/${chat.body.id}/messages`, { token: member.token, body: { body: 'pic', kind: 'IMAGE', attachments: ['https://example.org/a.jpg'] } });
    assert.equal(pic.status, 400);
    const fine = await api.request('POST', `/experience-chats/${chat.body.id}/messages`, { token: member.token, body: { body: 'See you at the run on Saturday!' } });
    assert.equal(fine.status, 201);
    // Members delete their own messages, never someone else's.
    const other = await api.register('r31other');
    await api.request('POST', `/community/xp/communities/${slug}/join`, { token: other.token, body: {} });
    await api.request('POST', '/experience-chats/open', { token: other.token, body: { subjectType: 'COMMUNITY', subjectId: communityId } });
    assert.equal((await api.request('DELETE', `/experience-chats/${chat.body.id}/messages/${fine.body.id}`, { token: other.token })).status, 403);
    assert.equal((await api.request('DELETE', `/experience-chats/${chat.body.id}/messages/${fine.body.id}`, { token: member.token })).status, 200);
  });

  test('people are found worldwide by name or username', async () => {
    const seeker = await api.register('r31seeker');
    const target = await api.register('r31findme');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    const found = await api.request('GET', `/social/players?q=${encodeURIComponent(user.username ?? user.name)}`, { token: seeker.token });
    assert.ok(found.body.items.some((p: { id: string }) => p.id === target.id));
  });
});
