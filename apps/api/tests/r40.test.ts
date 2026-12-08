import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R40: Explore directory, Experiences showcase, and the Content Publisher's guarantees. */
let api: Api;
let admin: string;
let member: string;
const stamp = Date.now().toString(36);
let categoryId = '';
let countryId = '';
let cityId = '';

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  member = await api.login(ACCOUNTS.grace);
  categoryId = (await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', name: 'Hotels' } })).id;
  countryId = (await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } })).id;
  cityId = (await prisma.city.create({ data: { countryId, name: `Showville ${stamp}`, slug: `showville-${stamp}` } })).id;
});
after(async () => api.close());

describe('R40 Explore', () => {
  test('communities: real chips with counts, and no gaming communities (they live in the Gaming Hub)', async () => {
    const r = await api.request('GET', '/public/xp/explore?tab=communities');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.chips.map((c: { key: string }) => c.key), ['sports', 'entertainment', 'arts', 'tech', 'lifestyle', 'other']);
    const sum = r.body.chips.reduce((n: number, c: { count: number }) => n + c.count, 0);
    assert.equal(sum, r.body.all);
    const ids = r.body.items.map((c: { id: string }) => c.id);
    if (ids.length) {
      const games = await prisma.community.count({ where: { id: { in: ids }, category: { kind: 'GAME' } } });
      assert.equal(games, 0);
    }
  });

  test('events tab and activities tab answer with the same shape', async () => {
    for (const tab of ['events', 'activities']) {
      const r = await api.request('GET', `/public/xp/explore?tab=${tab}&country=TZ`);
      assert.equal(r.status, 200);
      assert.equal(r.body.tab, tab);
      assert.ok(Array.isArray(r.body.items) && Array.isArray(r.body.chips));
    }
  });
});

describe('R40 Experiences showcase', () => {
  test('“Visited by Enhakkore” only for places with a visit date; videos come from the place', async () => {
    const visited = await prisma.place.create({ data: { slug: `visited-${stamp}`, name: `Visited Lodge ${stamp}`, categoryId, countryId, cityId, coverImage: '/packages/arusha/mount-meru.webp', status: 'PUBLISHED', publishedAt: new Date(), visitedAt: new Date('2026-11-01'), videos: JSON.stringify([{ url: 'https://www.youtube.com/watch?v=abcdefgh', title: `Our stay ${stamp}`, addedAt: '2026-11-02' }]) } });
    await prisma.place.create({ data: { slug: `notvisited-${stamp}`, name: `Other Lodge ${stamp}`, categoryId, countryId, cityId, coverImage: '/packages/arusha/mount-meru.webp', status: 'PUBLISHED', publishedAt: new Date() } });
    const r = await api.request('GET', '/public/xp/showcase?country=TZ');
    assert.equal(r.status, 200);
    const names = r.body.visits.map((p: { name: string }) => p.name);
    assert.ok(names.includes(visited.name));
    assert.ok(!names.includes(`Other Lodge ${stamp}`));
    assert.ok(r.body.videos.some((v: { title: string; place: { slug: string } }) => v.title === `Our stay ${stamp}` && v.place.slug === visited.slug));
    const profile = await api.request('GET', `/public/places/${visited.slug}`);
    assert.ok(profile.body.place.visitedAt);
    assert.equal(profile.body.place.videos.length, 1);
  });
});

describe('R40 Content Publisher', () => {
  test('publishing twice with the same key makes one record', async () => {
    const body = { values: { name: `Once Hotel ${stamp}`, categoryId, countryId, cityId, status: 'DRAFT' }, publishKey: `k${stamp}abcdef` };
    const first = await api.request('POST', '/cc/r/places', { body, token: admin });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await api.request('POST', '/cc/r/places', { body, token: admin });
    assert.equal(second.status, 200);
    assert.equal(second.body.id, first.body.id);
    assert.equal(second.body.replayed, true);
    assert.equal(await prisma.place.count({ where: { name: `Once Hotel ${stamp}` } }), 1);
  });

  test('the same business in the same city is refused, pointing to the existing listing', async () => {
    const r = await api.request('POST', '/cc/r/places', { body: { values: { name: `  once hotel ${stamp} `, categoryId, countryId, cityId } }, token: admin });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'duplicate');
    assert.ok(r.body.error.fields.existingId);
  });

  test('community post: staff only, sent once per key, lands in the community chat', async () => {
    const community = await prisma.community.findFirstOrThrow({ where: { kind: 'COMMUNITY', parentId: null } });
    const denied = await api.request('POST', `/cc/communities/${community.id}/posts`, { body: { body: 'hello' }, token: member });
    assert.ok([401, 403].includes(denied.status));
    const body = { body: `Team post ${stamp}`, publishKey: `p${stamp}abcdef` };
    const a = await api.request('POST', `/cc/communities/${community.id}/posts`, { body, token: admin });
    assert.equal(a.status, 201);
    const b = await api.request('POST', `/cc/communities/${community.id}/posts`, { body, token: admin });
    assert.equal(b.status, 200);
    assert.equal(b.body.id, a.body.id);
    assert.equal(await prisma.message.count({ where: { body: `Team post ${stamp}` } }), 1);
  });

  test('a member cannot create content through the control centre', async () => {
    const r = await api.request('POST', '/cc/r/places', { body: { values: { name: `Sneaky ${stamp}`, categoryId, countryId } }, token: member });
    assert.ok([401, 403].includes(r.status));
  });
});
