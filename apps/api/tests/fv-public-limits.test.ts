/**
 * Final verification, app security F3–F5:
 *  - Google photo links on place cards were built without /api, so they led nowhere.
 *  - The photo route (each answer a billed Google call) and the directions route (a free
 *    public road router) had no per-connection limit: public reads skip the general limits.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { env } from '../src/env';
import { setGoogleFetch } from '../src/services/googlePlaces';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const realFetch = globalThis.fetch;
let mediaCalls = 0;
let slug = '';

before(async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'test-key';
  setGoogleFetch(async (input, init) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.includes(`/places/fvg-${stamp}`) && !url.includes('/media')) return json({ photos: [{ name: `places/fvg-${stamp}/photos/p1` }] });
    if (url.includes('/media')) { mediaCalls += 1; return json({ photoUri: 'https://lh3.googleusercontent.com/fv-photo' }); }
    return realFetch(input, init);
  });
  api = await startApi();
  const category = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', name: 'Hotels' } });
  const country = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
  const city = await prisma.city.create({ data: { countryId: country.id, name: `FV Photo City ${stamp}`, slug: `fv-photo-city-${stamp}` } });
  slug = `fv-google-hotel-${stamp}`;
  await prisma.place.create({ data: { slug, name: `FV Google Hotel ${stamp}`, categoryId: category.id, countryId: country.id, cityId: city.id, latitude: -3.37, longitude: 36.68, status: 'PUBLISHED', publishedAt: new Date(), infoSource: 'UNVERIFIED', googlePlaceId: `fvg-${stamp}`, googlePhotoCount: 1 } });
});
after(async () => {
  setGoogleFetch(null);
  delete process.env.GOOGLE_MAPS_API_KEY;
  await api.close();
});

const origin = () => api.base.replace(/\/api$/, '');

describe('public photos and directions', () => {
  test('a place card\'s Google photo link reaches the photo', async () => {
    const list = await api.request('GET', `/public/places?city=fv-photo-city-${stamp}&pageSize=60`);
    const item = list.body.items.find((p: { slug: string }) => p.slug === slug);
    assert.ok(item?.coverImage, JSON.stringify(list.body.items.map((p: { slug: string }) => p.slug)));
    assert.ok(item.coverImage.startsWith(env.apiUrl), item.coverImage);
    const followed = await fetch(origin() + item.coverImage.slice(env.apiUrl.length), { redirect: 'manual' });
    assert.equal(followed.status, 302, `the link ${item.coverImage} answered ${followed.status}`);
    assert.equal(followed.headers.get('location'), 'https://lh3.googleusercontent.com/fv-photo');
  });

  test('the same photo and size asked again does not cost another Google call', async () => {
    const before = mediaCalls;
    for (let i = 0; i < 3; i += 1) await fetch(`${api.base}/public/places/${slug}/photo/0?w=1500`, { redirect: 'manual' });
    assert.equal(mediaCalls - before, 1);
  });

  test('one connection is limited on the photo route and on directions', async () => {
    const headers = { 'x-forwarded-for': '198.18.99.1' };
    let last = 0;
    for (let i = 0; i < 121; i += 1) last = (await api.request('GET', `/public/places/fv-nothing-${stamp}/photo/0`, { headers })).status;
    assert.equal(last, 429, 'photo route');
    const other = { 'x-forwarded-for': '198.18.99.2' };
    for (let i = 0; i < 31; i += 1) last = (await api.request('GET', '/public/route?from=bad&to=bad', { headers: other })).status;
    assert.equal(last, 429, 'directions route');
  });
});
