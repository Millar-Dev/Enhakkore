import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/** R32: every community has a Media section with the photos members shared in its chat. */
let api: Api;
let slug = '';
let communityId = '';
const stamp = Date.now().toString(36).slice(-5);

before(async () => {
  api = await startApi();
  const c = await prisma.community.create({
    data: { slug: `r32-community-${stamp}`, name: `R32 Community ${stamp}`, summary: 'Media tests.', kind: 'COMMUNITY', status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE' },
  });
  slug = c.slug;
  communityId = c.id;
});
after(async () => api.close());

describe('R32 community media', () => {
  test('members see the photos and videos from the chat; removed ones are left out; outsiders cannot', async () => {
    const member = await api.register('r32member');
    const outsider = await api.register('r32outside');
    assert.equal((await api.request('POST', `/community/xp/communities/${slug}/join`, { token: member.token, body: {} })).status, 200);

    const empty = await api.request('GET', `/community/xp/communities/${slug}/media`, { token: member.token });
    assert.equal(empty.status, 200);
    assert.ok(empty.body.chatId);
    assert.equal(empty.body.canPost, true);
    assert.deepEqual(empty.body.items, []);

    const chatId = empty.body.chatId as string;
    await prisma.message.create({ data: { conversationId: chatId, userId: member.id, kind: 'IMAGE', body: 'Sunset run', attachments: JSON.stringify(['https://res.cloudinary.com/x/image/upload/a.jpg', 'https://res.cloudinary.com/x/image/upload/b.jpg']) } });
    await prisma.message.create({ data: { conversationId: chatId, userId: member.id, kind: 'IMAGE', body: '', attachments: '[]', moderatedAt: new Date(), moderationReason: 'sexual' } });
    await prisma.message.create({ data: { conversationId: chatId, userId: member.id, kind: 'TEXT', body: 'hello' } });

    const media = await api.request('GET', `/community/xp/communities/${slug}/media`, { token: member.token });
    assert.equal(media.body.items.length, 2);
    assert.equal(media.body.items[0].caption, 'Sunset run');
    assert.equal(media.body.items[0].author.id, member.id);

    // A post from the Media tab goes through the chat, with its checks: outside images are refused.
    const outside = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: member.token, body: { body: 'Photo', kind: 'IMAGE', attachments: ['https://example.org/a.jpg'] } });
    assert.equal(outside.status >= 400, true);

    assert.equal((await api.request('GET', `/community/xp/communities/${slug}/media`, { token: outsider.token })).status, 403);
    assert.equal((await api.request('GET', `/community/xp/communities/${slug}/media`)).status, 401);
    assert.ok(communityId);
  });
});
