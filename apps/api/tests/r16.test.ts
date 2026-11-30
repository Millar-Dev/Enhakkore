import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setGoogleFetch, matchPlacesBatch } from '../src/services/googlePlaces';
import { prisma, startApi, type Api } from './helpers';

/**
 * R16: Explore lists only places with photos; Google Places supplies photos
 * live (only the place ID is stored); the key never reaches the browser.
 */
let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const realFetch = globalThis.fetch;
const calls: string[] = [];
let categoryId = '';
let cityId = '';
let countryId = '';

before(async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'test-key';
  setGoogleFetch(async (input, init) => {
    const url = String(input);
    calls.push(url);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('places:searchText')) {
      const q = JSON.parse(String(init?.body)).textQuery as string;
      if (q.includes('Nowhere')) return json({ places: [] });
      return json({ places: [{ id: `gid-${stamp}`, displayName: { text: q.split(',')[0] }, location: { latitude: -3.37, longitude: 36.68 }, photos: [{ name: `places/gid-${stamp}/photos/p1`, authorAttributions: [{ displayName: 'Photographer One', uri: 'https://maps.google.com/u/1' }] }, { name: `places/gid-${stamp}/photos/p2` }] }] });
    }
    if (url.includes(`/places/gid-${stamp}`) && !url.includes('/media')) return json({ photos: [{ name: `places/gid-${stamp}/photos/p1`, authorAttributions: [{ displayName: 'Photographer One', uri: 'https://maps.google.com/u/1' }] }, { name: `places/gid-${stamp}/photos/p2` }] });
    if (url.includes('/media')) return json({ photoUri: 'https://lh3.googleusercontent.com/test-photo' });
    return realFetch(input, init);
  });
  api = await startApi();
  const cat = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', name: 'Hotels' } });
  categoryId = cat.id;
  const country = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
  countryId = country.id;
  cityId = (await prisma.city.create({ data: { countryId, name: `Photoville ${stamp}`, slug: `photoville-${stamp}` } })).id;
  for (const [name, cover] of [[`Own Photo Hotel ${stamp}`, '/packages/arusha/mount-meru.webp'], [`Google Hotel ${stamp}`, null], [`Nowhere Hotel ${stamp}`, null]] as const) {
    await prisma.place.create({ data: { slug: name.toLowerCase().replace(/\s+/g, '-'), name, categoryId, countryId, cityId, latitude: -3.37, longitude: 36.68, coverImage: cover, status: 'PUBLISHED', publishedAt: new Date(), infoSource: 'UNVERIFIED' } });
  }
});
after(async () => {
  setGoogleFetch(null);
  delete process.env.GOOGLE_MAPS_API_KEY;
  await api.close();
});

describe('photos only', () => {
  test('places without any photo are not listed in Explore', async () => {
    const before = await api.request('GET', `/public/places?city=photoville-${stamp}&pageSize=60`);
    const names = before.body.items.map((p: { name: string }) => p.name);
    assert.ok(names.includes(`Own Photo Hotel ${stamp}`));
    assert.ok(!names.includes(`Google Hotel ${stamp}`) && !names.includes(`Nowhere Hotel ${stamp}`));
  });

  test('Google matching stores only the place ID and count; the listing then shows Google photos through our server', async () => {
    const result = await matchPlacesBatch(200);
    assert.ok(result.matched >= 1, JSON.stringify(result));
    const g = await prisma.place.findFirstOrThrow({ where: { name: `Google Hotel ${stamp}` } });
    assert.equal(g.googlePlaceId, `gid-${stamp}`);
    assert.equal(g.googlePhotoCount, 2);
    assert.equal(g.coverImage, null, 'no Google photo is copied into our database');
    const none = await prisma.place.findFirstOrThrow({ where: { name: `Nowhere Hotel ${stamp}` } });
    assert.ok(none.googleCheckedAt && !none.googlePlaceId);

    const list = await api.request('GET', `/public/places?city=photoville-${stamp}&pageSize=60`);
    const item = list.body.items.find((p: { name: string }) => p.name === `Google Hotel ${stamp}`);
    assert.ok(item, 'listed now that it has photos');
    assert.equal(item.photoSource, 'GOOGLE');
    assert.match(item.coverImage, /\/public\/places\/.+\/photo\/0/);
    assert.ok(!JSON.stringify(list.body).includes('test-key'), 'the key is never sent out');
    assert.ok(!list.body.items.some((p: { name: string }) => p.name === `Nowhere Hotel ${stamp}`));

    const detail = await api.request('GET', `/public/places/${g.slug}`);
    assert.equal(detail.body.photoSource, 'GOOGLE');
    assert.equal(detail.body.photos.length, 2);
    assert.deepEqual(detail.body.photoCredits, [{ name: 'Photographer One', uri: 'https://maps.google.com/u/1' }]);
  });

  test('a photo address redirects to Google’s temporary image, without the key', async () => {
    const g = await prisma.place.findFirstOrThrow({ where: { name: `Google Hotel ${stamp}` } });
    const r = await fetch(`${api.base}/public/places/${g.slug}/photo/0`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), 'https://lh3.googleusercontent.com/test-photo');
  });
});
