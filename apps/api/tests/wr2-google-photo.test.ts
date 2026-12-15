import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setGoogleFetch } from '../src/services/googlePlaces';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Place cards only point at /public/places/:slug/photo/0 (our Google photo
 * proxy) when Google is switched on — the same rule as withPlaceImages in
 * routes/public.ts. Checked on the Experiences showcase, the saved list and
 * the wishlist covers. No real network: the key is a stub and fetch is stubbed.
 */

let api: Api;
let token: string;
let wishlistId: string;
const stamp = Date.now().toString(36);
const slug = `wr2-gphoto-${stamp}`;
const calls: string[] = [];

before(async () => {
  delete process.env.GOOGLE_MAPS_API_KEY;
  setGoogleFetch(async (input) => {
    calls.push(String(input));
    return new Response('{}', { status: 404 });
  });
  api = await startApi();
  const tz = await prisma.country.findUniqueOrThrow({ where: { code: 'TZ' } });
  const cat = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', section: 'ATTRACTIONS' } });
  const place = await prisma.place.create({
    data: { slug, name: `WR2 Google Place ${stamp}`, categoryId: cat.id, countryId: tz.id, status: 'PUBLISHED', isDemo: false, visitedAt: new Date(), googlePlaceId: `gid-${stamp}`, googlePhotoCount: 3 },
  });
  token = await api.login(ACCOUNTS.michael);
  const list = await api.request('POST', '/community/wishlists', { token, body: { name: `WR2 ${stamp}` } });
  assert.ok(list.status === 201 || list.status === 200, JSON.stringify(list.body));
  wishlistId = list.body.wishlist.id;
  const saved = await api.request('POST', '/community/saved', { token, body: { itemType: 'PLACE', itemId: place.id, wishlistId } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
});
after(async () => {
  setGoogleFetch(null);
  delete process.env.GOOGLE_MAPS_API_KEY;
  await api.close();
});

async function images() {
  const show = await api.request('GET', '/public/xp/showcase?country=TZ');
  const visit = show.body.visits.find((p: { slug: string }) => p.slug === slug);
  const saved = (await api.request('GET', '/community/saved', { token })).body.find((s: { href: string }) => s.href === `/experiences/places/${slug}`);
  const lists = (await api.request('GET', '/community/wishlists', { token })).body.items.find((l: { id: string }) => l.id === wishlistId);
  return { visit: visit?.image as string | null | undefined, saved: saved?.image as string | null | undefined, cover: lists?.cover as string | null | undefined };
}

describe('Google photo URLs follow googleEnabled()', () => {
  test('no Google key: no /photo/0 URL anywhere, the image is null', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    const r = await images();
    assert.equal(r.visit, null);
    assert.equal(r.saved, null);
    assert.equal(r.cover, null);
  });

  test('with a key: unchanged, the card points at our photo proxy', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'test-stub-key';
    try {
      const r = await images();
      assert.match(String(r.visit), new RegExp(`/public/places/${slug}/photo/0\\?w=800$`));
      assert.match(String(r.saved), new RegExp(`/public/places/${slug}/photo/0\\?w=600$`));
      assert.match(String(r.cover), new RegExp(`/public/places/${slug}/photo/0\\?w=600$`));
    } finally {
      delete process.env.GOOGLE_MAPS_API_KEY;
    }
    // Building the URL never calls Google.
    assert.equal(calls.length, 0);
  });
});
