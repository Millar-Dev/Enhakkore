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

describe('R32 category pages: subcategories, own contents, near the member first', () => {
  test('a category lists only its own communities, its chips filter groups, and the member\'s country comes first', async () => {
    const cat = await prisma.category.create({ data: { kind: 'ACTIVITY', name: 'Movies & Cinema', slug: `r32-movies-${stamp}`, experienceSection: 'ENTERTAINMENT', status: 'PUBLISHED' } });
    const other = await prisma.category.create({ data: { kind: 'ACTIVITY', name: 'Anime & Manga', slug: `r32-anime-${stamp}`, experienceSection: 'ENTERTAINMENT', status: 'PUBLISHED' } });
    const tz = await prisma.country.upsert({ where: { code: 'TZ' }, update: {}, create: { code: 'TZ', name: 'Tanzania', slug: 'tanzania' } });
    const ke = await prisma.country.upsert({ where: { code: 'KE' }, update: {}, create: { code: 'KE', name: 'Kenya', slug: 'kenya' } });
    const base = { kind: 'COMMUNITY', status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE' };
    await prisma.community.create({ data: { ...base, slug: `r32-ke-${stamp}`, name: `Kenya Movies ${stamp}`, summary: 'Films in Kenya.', featured: true, categoryId: cat.id, countryId: ke.id } });
    const mine = await prisma.community.create({ data: { ...base, slug: `r32-tz-${stamp}`, name: `Tanzania Movies ${stamp}`, summary: 'Films in Tanzania.', categoryId: cat.id, countryId: tz.id } });
    await prisma.community.create({ data: { ...base, kind: 'GROUP', slug: `r32-horror-${stamp}`, name: 'Horror', summary: 'Horror and suspense fans.', parentId: mine.id, categoryId: cat.id } });
    await prisma.community.create({ data: { ...base, slug: `r32-anime-c-${stamp}`, name: `Anime ${stamp}`, summary: 'Anime.', categoryId: other.id } });

    const visitor = await api.request('GET', `/public/xp/categories/${cat.slug}/browse`);
    assert.equal(visitor.status, 200);
    assert.equal(visitor.body.category.name, 'Movies & Cinema');
    assert.deepEqual(visitor.body.items.map((c: { name: string }) => c.name), [`Kenya Movies ${stamp}`, `Tanzania Movies ${stamp}`]);
    assert.ok(visitor.body.topics.some((t: { label: string; count: number }) => t.label === 'Horror' && t.count === 1));
    assert.ok(!visitor.body.topics.some((t: { label: string }) => /sport/i.test(t.label)));

    const member = await api.register('r32near'); // lives in Tanzania
    const near = await api.request('GET', `/public/xp/categories/${cat.slug}/browse`, { token: member.token });
    assert.equal(near.body.items[0].name, `Tanzania Movies ${stamp}`);
    assert.equal(near.body.near.country, 'tanzania');

    const horror = await api.request('GET', `/public/xp/categories/${cat.slug}/browse?topic=horror`);
    assert.deepEqual(horror.body.items.map((c: { name: string }) => c.name), ['Horror']);
    assert.equal(horror.body.items[0].parent, `Tanzania Movies ${stamp}`);

    // The communities directory also lists the member's country first.
    const dir = await api.request('GET', `/public/xp/communities?section=ENTERTAINMENT&category=${cat.slug}&page=1`, { token: member.token });
    assert.equal(dir.body.items[0].name, `Tanzania Movies ${stamp}`);

    const esports = await prisma.category.create({ data: { kind: 'ACTIVITY', name: 'Esports & Spectator Entertainment', slug: `r32-esports-${stamp}`, experienceSection: 'ENTERTAINMENT', status: 'PUBLISHED' } });
    assert.equal((await api.request('GET', `/public/xp/categories/${esports.slug}/browse`)).body.redirect, '/experiences/gaming');
  });
});
