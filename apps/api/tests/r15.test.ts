import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setOsmFetch } from '../src/services/osm';
import { boxAround, nextCity, AUTO_DEFAULTS } from '../src/services/placesAutoImport';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * R15: automatic Explore import, town by town, from OpenStreetMap (recorded
 * answers here), published as "Not yet verified", and the team's list of
 * listings with missing information.
 */
let api: Api;
let admin: string;
const stamp = Date.now().toString(36).slice(-5);
const base = 900_000_000 + Math.floor(Math.random() * 90_000_000);
const realFetch = globalThis.fetch;
const OVERPASS = {
  elements: [
    { type: 'node', id: base + 1, lat: -6.77, lon: 39.27, tags: { tourism: 'hotel', name: `Auto Hotel ${stamp}`, phone: '+255 22 111 1111' } },
    { type: 'node', id: base + 2, lat: -6.78, lon: 39.26, tags: { amenity: 'restaurant', name: `Auto Grill ${stamp}`, opening_hours: 'Mo-Su 10:00-22:00' } },
    { type: 'node', id: base + 3, lat: -6.79, lon: 39.25, tags: { amenity: 'bar', name: `Auto Lounge ${stamp}`, live_music: 'yes' } },
  ],
};

before(async () => {
  setOsmFetch(async (input, init) => {
    const url = String(input);
    if (url.includes('overpass')) {
      const body = decodeURIComponent(String(init?.body ?? ''));
      // Hand each kind only its own places, as the real service would.
      const pick = body.includes('tourism') ? 0 : body.includes('"restaurant"') ? 1 : body.includes('bar|pub') ? 2 : -1;
      return new Response(JSON.stringify({ elements: pick >= 0 ? [OVERPASS.elements[pick]] : [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(input, init);
  });
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  setOsmFetch(null);
  await api.close();
});

describe('automatic import', () => {
  test('towns are taken largest first, and the search box grows with the town', () => {
    const first = nextCity({ ...AUTO_DEFAULTS, countries: ['TZ'], done: {} });
    assert.ok(first && first.country === 'TZ' && first.population > 1_000_000, JSON.stringify(first));
    const second = nextCity({ ...AUTO_DEFAULTS, countries: ['TZ'], done: { [`TZ|${first!.name}`]: { at: '', created: 0, skipped: 0 } } });
    assert.ok(second && second.name !== first!.name && second.population <= first!.population);
    const [s1, , n1] = boxAround(0, 30, 10_000);
    const [s2, , n2] = boxAround(0, 30, 4_000_000);
    assert.ok(n2 - s2 > n1 - s1);
  });

  test('settings are saved; running a town publishes its places marked not verified, without duplicates', async () => {
    const saved = await api.request('PUT', '/cc/places-import/auto', { token: admin, body: { enabled: false, countries: ['TZ'], minPopulation: 20000, perKind: 10, kinds: ['stays', 'restaurants', 'bars'], publish: true, enrichWebsites: false } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const bad = await api.request('PUT', '/cc/places-import/auto', { token: admin, body: { enabled: true, countries: ['QQ'], minPopulation: 20000, perKind: 10, kinds: ['stays'], publish: true, enrichWebsites: false } });
    assert.equal(bad.status, 422);
    const run = await api.request('POST', '/cc/places-import/auto/run', { token: admin });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.result.error, null, JSON.stringify(run.body));
    const places = await prisma.place.findMany({ where: { name: { contains: stamp } }, include: { category: true } });
    assert.equal(places.length, 3);
    assert.ok(places.every((p) => p.status === 'PUBLISHED' && p.infoSource === 'UNVERIFIED' && p.sourceUrl?.includes('openstreetmap.org')));
    assert.deepEqual(new Set(places.map((p) => p.category?.name)), new Set(['Hotels', 'Restaurants', 'Bars & lounges']));
    // Listed on the public Explore pages.
    const pub = await api.request('GET', `/public/places/${places[0]!.slug}`);
    assert.equal(pub.status, 200);
    // The same town is never imported twice; the next run moves on.
    const again = await api.request('POST', '/cc/places-import/auto/run', { token: admin });
    assert.notEqual(again.body.result?.city, run.body.result.city);
    assert.equal(await prisma.place.count({ where: { name: { contains: stamp } } }), 3);
    const state = await api.request('GET', '/cc/places-import/auto', { token: admin });
    assert.ok(state.body.recent.some((r: { city: string }) => r.city === run.body.result.city));
  });

  test('the missing-information list shows what each listing lacks, and the team can fill it', async () => {
    const r = await api.request('GET', `/cc/places-import/missing?q=${encodeURIComponent(`Auto Lounge ${stamp}`)}`, { token: admin });
    assert.equal(r.status, 200);
    const lounge = r.body.items[0];
    assert.ok(lounge.missing.includes('Phone') && lounge.missing.includes('Opening hours') && lounge.missing.includes('Description'), JSON.stringify(lounge));
    await prisma.place.update({ where: { id: lounge.id }, data: { phone: '+255 700 000 000', openingHours: JSON.stringify([{ days: 'Daily', hours: '18:00–02:00' }]) } });
    const after = await api.request('GET', `/cc/places-import/missing?q=${encodeURIComponent(`Auto Lounge ${stamp}`)}&field=Phone`, { token: admin });
    assert.equal(after.body.items.length, 0, 'filled details leave the list');
  });

  test('only the team can change the import', async () => {
    const m = await api.register('autoimp');
    assert.equal((await api.request('POST', '/cc/places-import/auto/run', { token: m.token })).status, 403);
  });
});
