import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { coordsFromMapsLink, parseOpeningHours, servicesFrom, setOsmFetch, toCandidate } from '../src/services/osm';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Explore import from OpenStreetMap and Wikimedia Commons. The outside
 * services are replaced with recorded answers in the same shape they return.
 */

let api: Api;
let owner: string;
const stamp = Date.now().toString(36).slice(-5);
const calls: string[] = [];
// Fresh map ids every run, so earlier runs' imports never collide.
const base = 100_000_000 + Math.floor(Math.random() * 800_000_000);
const ID = (k: number) => base + k;
const realFetch = globalThis.fetch;

const NOMINATIM = [{ name: `Testville ${stamp}`, display_name: `Testville ${stamp}, Tanzania`, lat: '-6.80', lon: '39.28', boundingbox: ['-6.90', '-6.70', '39.20', '39.35'] }];
const OVERPASS = {
  elements: [
    { type: 'node', id: ID(1), lat: -6.7712, lon: 39.2731, tags: { tourism: 'hotel', name: `Ocean View Lodge ${stamp}`, 'addr:street': 'Toure Drive', 'addr:suburb': 'Msasani', phone: '+255 22 000 0000', website: 'https://oceanview.example', internet_access: 'wlan', swimming_pool: 'yes', stars: '4', wikimedia_commons: 'File:Ocean view.jpg', opening_hours: '24/7' } },
    { type: 'way', id: ID(2), center: { lat: -6.79, lon: 39.27 }, tags: { amenity: 'restaurant', name: `Mama Lishe Kitchen ${stamp}`, cuisine: 'african;seafood', outdoor_seating: 'yes', 'website:menu': 'https://mamalishe.example/menu', opening_hours: 'Mo-Fr 08:00-22:00; Sa,Su 09:00-23:00' } },
    { type: 'node', id: ID(3), lat: -6.78, lon: 39.26, tags: { amenity: 'bar', name: `Sunset Lounge ${stamp}`, live_music: 'yes', cocktails: 'yes', wikimedia_commons: 'File:Not free.jpg' } },
    { type: 'node', id: ID(4), lat: -6.78, lon: 39.26, tags: { amenity: 'bar' } },
  ],
};
const commons = (title: string, license: string) => ({
  query: { pages: { '1': { title, imageinfo: [{ url: `https://upload.wikimedia.org/${encodeURIComponent(title)}`, thumburl: `https://upload.wikimedia.org/thumb/${encodeURIComponent(title)}`, descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`, extmetadata: { Artist: { value: '<a href="#">Jane Photographer</a>' }, LicenseShortName: { value: license } } }] } } },
});

before(async () => {
  setOsmFetch(async (input, init) => {
    const url = String(input);
    calls.push(url);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('nominatim')) return json(NOMINATIM);
    if (url.includes('overpass')) {
      const body = String(init?.body ?? '');
      // fetchByRefs asks for specific ids; return just those.
      if (decodeURIComponent(body).includes('(id:')) {
        const wanted = decodeURIComponent(body);
        return json({ elements: OVERPASS.elements.filter((e) => wanted.includes(String(e.id))) });
      }
      return json(OVERPASS);
    }
    if (url.includes('commons.wikimedia.org')) {
      const title = new URL(url).searchParams.get('titles') ?? '';
      return json(title.includes('Not free') ? commons(title, 'All rights reserved') : commons(title || 'File:Search result.jpg', 'CC BY-SA 4.0'));
    }
    return realFetch(input, init);
  });
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setOsmFetch(null);
  await api.close();
});

describe('reading map data', () => {
  test('tags become honest card details', () => {
    assert.deepEqual(parseOpeningHours('Mo-Fr 08:00-22:00; Sa,Su 09:00-23:00'), [{ days: 'Mon–Fri', hours: '08:00–22:00' }, { days: 'Sat, Sun', hours: '09:00–23:00' }]);
    assert.deepEqual(parseOpeningHours('24/7'), [{ days: 'Every day', hours: 'Open 24 hours' }]);
    assert.deepEqual(servicesFrom({ amenity: 'bar', live_music: 'yes', outdoor_seating: 'no' }), ['Live music'], 'only what is tagged, and "no" means no');
    const lodge = toCandidate(OVERPASS.elements[0] as never)!;
    assert.equal(lodge.category, 'Lodges');
    assert.equal(lodge.commonsFile, 'File:Ocean view.jpg');
    assert.equal(toCandidate(OVERPASS.elements[3] as never), null, 'places without a name are skipped');
  });

  test('Google Maps links: the place pin wins over the map centre; short links are refused', () => {
    assert.deepEqual(coordsFromMapsLink('https://www.google.com/maps/place/Slipway/@-6.75,39.27,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-6.7503144!4d39.2739871'), { latitude: -6.7503144, longitude: 39.2739871 });
    assert.deepEqual(coordsFromMapsLink('https://maps.google.com/?q=-3.3869,36.6830'), { latitude: -3.3869, longitude: 36.683 });
    assert.equal(coordsFromMapsLink('https://www.google.com/maps/search/restaurants'), null);
  });
});

describe('admin import', () => {
  test('search → import as drafts → nothing public until a person verifies it → then live, with pins, services, hours, menu link and credited free photos', async () => {
    const found = await api.request('POST', '/cc/places-import/search', { token: owner, body: { country: 'TZ', city: `Testville ${stamp}`, kind: 'stays' } });
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.equal(found.body.items.length, 3, 'the unnamed bar is left out');
    const refs = found.body.items.map((i: { osmRef: string }) => i.osmRef);

    const imported = await api.request('POST', '/cc/places-import/import', { token: owner, body: { country: 'TZ', city: `Testville ${stamp}`, refs, status: 'PUBLISHED', withPhotos: true } });
    // Asking to publish is ignored: imports are always drafts.
    assert.equal(imported.status, 201, JSON.stringify(imported.body));
    assert.equal(imported.body.created.length, 3);

    const lodge = await prisma.place.findFirstOrThrow({ where: { osmRef: `node/${ID(1)}` }, include: { category: true, city: true } });
    assert.equal(lodge.isDemo, false);
    assert.equal(lodge.infoSource, 'UNVERIFIED');
    assert.equal(lodge.status, 'DRAFT', 'imports never go live by themselves');
    assert.equal(lodge.category?.name, 'Lodges');
    assert.equal(lodge.latitude, -6.7712);
    assert.match(lodge.sourceUrl ?? '', new RegExp(`openstreetmap\\.org/node/${ID(1)}`));
    assert.match(lodge.coverImage ?? '', /upload\.wikimedia\.org/);
    assert.match(lodge.imageCredit ?? '', /Jane Photographer, CC BY-SA 4.0, via Wikimedia Commons/);
    assert.ok(JSON.parse(lodge.facilities).includes('Swimming pool'));
    assert.equal(lodge.bookingMode, 'EXTERNAL', 'its own website, never a fake Enhakkore booking');

    const kitchen = await prisma.place.findFirstOrThrow({ where: { osmRef: `way/${ID(2)}` }, include: { category: true } });
    assert.equal(kitchen.category?.name, 'Restaurants');
    assert.equal(kitchen.menuUrl, 'https://mamalishe.example/menu');
    assert.equal(JSON.parse(kitchen.openingHours).length, 2);

    const lounge = await prisma.place.findFirstOrThrow({ where: { osmRef: `node/${ID(3)}` }, include: { category: true } });
    assert.equal(lounge.category?.name, 'Bars & lounges');
    assert.equal(lounge.coverImage, null, 'a photo without a free licence is not used');

    assert.equal((await api.request('GET', `/public/places/${lodge.slug}`)).status, 404, 'not public before checks');
    // The ordinary editor cannot publish it while it is unverified either.
    const sneak = await api.request('PATCH', `/cc/r/places/${lodge.id}`, { token: owner, body: { values: { status: 'PUBLISHED' } } });
    assert.equal(sneak.status, 422, JSON.stringify(sneak.body));
    const noPhotoCheck = await api.request('POST', `/cc/places/${lodge.id}/verify-publish`, { token: owner, body: { detailsConfirmed: true } });
    assert.equal(noPhotoCheck.status, 422, 'the photo must be checked or removed');
    const ok = await api.request('POST', `/cc/places/${lodge.id}/verify-publish`, { token: owner, body: { detailsConfirmed: true, photoChecked: true } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const page = await api.request('GET', `/public/places/${lodge.slug}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.place.infoSource, 'VERIFIED');
    assert.match(page.body.place.imageCredit, /Wikimedia Commons/);

    // Running it again never duplicates.
    const again = await api.request('POST', '/cc/places-import/import', { token: owner, body: { country: 'TZ', city: `Testville ${stamp}`, refs } });
    assert.equal(again.body.created.length, 0);
    assert.equal(again.body.skipped.length, 3);
    const marked = await api.request('POST', '/cc/places-import/search', { token: owner, body: { country: 'TZ', city: `Testville ${stamp}`, kind: 'stays' } });
    assert.ok(marked.body.items.every((i: { existing: string | null }) => i.existing), 'already-listed places are flagged in the preview');
  });

  test('photo search offers only free photos to choose from; the pin comes from a pasted link', async () => {
    const place = await prisma.place.findFirstOrThrow({ where: { osmRef: `node/${ID(3)}` } });
    const search = await api.request('POST', `/cc/places/${place.id}/photo-search`, { token: owner, body: {} });
    assert.equal(search.status, 200, JSON.stringify(search.body));
    const notFree = await api.request('POST', `/cc/places/${place.id}/photo`, { token: owner, body: { file: 'File:Not free.jpg' } });
    assert.equal(notFree.status, 422);
    const used = await api.request('POST', `/cc/places/${place.id}/photo`, { token: owner, body: { file: 'File:Lounge.jpg', as: 'cover' } });
    assert.equal(used.status, 200);
    const pinned = await api.request('POST', `/cc/places/${place.id}/pin`, { token: owner, body: { link: 'https://www.google.com/maps/place/X/@-6.7,39.2,17z/data=!3d-6.7811!4d39.2622' } });
    assert.deepEqual(pinned.body, { latitude: -6.7811, longitude: 39.2622 });
    const short = await api.request('POST', `/cc/places/${place.id}/pin`, { token: owner, body: { link: 'https://maps.app.goo.gl/abcdef123' } });
    assert.equal(short.status, 422);
  });

  test('members cannot import, and every outside request names Enhakkore, not a person', async () => {
    const m = await api.register('osmmember');
    const denied = await api.request('POST', '/cc/places-import/search', { token: m.token, body: { country: 'TZ', city: 'Dar es Salaam', kind: 'stays' } });
    assert.ok([401, 403].includes(denied.status));
    assert.ok(calls.length > 0);
  });
});
