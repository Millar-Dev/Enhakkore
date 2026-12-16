import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

/**
 * Explore redesign (website), additive and read-only:
 *  - every card carries `featured`, straight from the record's own column;
 *  - sort=near orders cards by distance from the chosen city (or country),
 *    across every country, unknown distances last, with distanceKm;
 *  - exclude=XX leaves one country out (Discover worldwide);
 *  - without these parameters the answer is what it was.
 */

type Helpers = typeof import('./helpers');
let h: Helpers;
let api: Awaited<ReturnType<Helpers['startApi']>>;
let envMod: typeof import('../src/env');
const stamp = Date.now().toString(36);
const Q = `WR3x${stamp}`;
const day = 864e5;

interface Card { title: string; featured: unknown; countryCode: string | null; city: string | null; distanceKm?: number | null; isDemo: boolean; startsAt: string | null }
const titles = (items: Card[]) => items.map((c) => c.title.replace(` ${Q}`, ''));

before(async () => {
  envMod = await import('../src/env');
  h = await import('./helpers');
  api = await h.startApi();
  const { prisma } = h;
  const tz = await prisma.country.findUniqueOrThrow({ where: { code: 'TZ' } });
  const ke = await prisma.country.findUniqueOrThrow({ where: { code: 'KE' } });
  // Real-world coordinates, private names so nothing else in the database matches.
  const city = (countryId: string, name: string, latitude: number | null, longitude: number | null) =>
    prisma.city.create({ data: { countryId, name: `${name} ${stamp}`, slug: `wr3-${name.toLowerCase()}-${stamp}`, latitude, longitude } });
  const origin = await city(tz.id, 'Coast', -6.79, 39.21); // Dar es Salaam
  const north = await city(tz.id, 'North', -3.37, 36.68); // Arusha, ~470 km
  const nairobi = await city(ke.id, 'Capital', -1.29, 36.82); // Nairobi, ~680 km, another country
  const west = await city(tz.id, 'Lake', -4.88, 29.63); // Kigoma, ~1080 km
  const blank = await city(ke.id, 'Blank', null, null); // no coordinates: falls back to Kenya's (1, 38)
  const act = (title: string, days: number, countryId: string | null, cityId: string | null, extra: Record<string, unknown> = {}) =>
    prisma.activity.create({ data: { slug: `wr3-${title.toLowerCase().replace(/\W+/g, '-')}-${stamp}`, title: `${title} ${Q}`, description: 'WR3', organiserName: 'WR3', status: 'PUBLISHED', visibility: 'PUBLIC', scheduleType: 'ONE_TIME', startsAt: new Date(Date.now() + days * day), countryId, cityId, ...extra } });
  // Dates chosen so the default (soonest-first) order differs from the distance order.
  await act('Lake', 1, tz.id, west.id);
  await act('Nowhere', 2, null, null); // no country: unknown distance
  await act('Capital', 3, ke.id, nairobi.id, { featured: true });
  await act('North', 4, tz.id, north.id);
  await act('Coast', 5, tz.id, origin.id);
  await act('Blank', 6, ke.id, blank.id);
  await act('Demo', 7, tz.id, origin.id, { isDemo: true });
  await prisma.event.create({ data: { slug: `wr3-e1-${stamp}`, title: `Featured event ${Q}`, description: 'WR3', startsAt: new Date(Date.now() + 9 * day), status: 'PUBLISHED', visibility: 'PUBLIC', countryId: tz.id, featured: true } });
  await prisma.event.create({ data: { slug: `wr3-e2-${stamp}`, title: `Plain event ${Q}`, description: 'WR3', startsAt: new Date(Date.now() + 8 * day), status: 'PUBLISHED', visibility: 'PUBLIC', countryId: ke.id } });
  await prisma.community.create({ data: { slug: `wr3-c1-${stamp}`, name: `Featured community ${Q}`, kind: 'COMMUNITY', status: 'PUBLISHED', countryId: tz.id, featured: true } });
  await prisma.community.create({ data: { slug: `wr3-c2-${stamp}`, name: `Plain community ${Q}`, kind: 'COMMUNITY', status: 'PUBLISHED', countryId: tz.id } });
});
after(async () => { await api.close(); });

const get = async (qs: string) => {
  const r = await api.request('GET', `/public/xp/explore?${qs}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { total: number; cities: { name: string }[]; items: Card[] };
};

describe('featured flag', () => {
  test('present and boolean on every card of every tab, true only where the record is featured', async () => {
    for (const tab of ['activities', 'events', 'communities']) {
      const all = await get(`tab=${tab}`);
      assert.ok(all.items.length > 0, tab);
      assert.ok(all.items.every((c) => typeof c.featured === 'boolean'), tab);
      assert.ok(all.items.every((c) => !('distanceKm' in c)), `${tab}: no distance without sort=near`);
    }
    const acts = (await get(`tab=activities&q=${Q}`)).items;
    assert.deepEqual(acts.filter((c) => c.featured).map((c) => c.title), [`Capital ${Q}`]);
    const events = (await get(`tab=events&q=${Q}`)).items;
    assert.deepEqual(events.filter((c) => c.featured).map((c) => c.title), [`Featured event ${Q}`]);
    const comms = (await get(`tab=communities&country=TZ&q=${Q}`)).items;
    assert.deepEqual(comms.map((c) => [c.title, c.featured]), [[`Featured community ${Q}`, true], [`Plain community ${Q}`, false]]);
  });
});

describe('default behaviour unchanged', () => {
  test('without sort: one country only, soonest first, the city filters', async () => {
    const tzOnly = await get(`tab=activities&country=TZ&q=${Q}`);
    assert.deepEqual(titles(tzOnly.items), ['Lake', 'North', 'Coast']);
    const world = await get(`tab=activities&q=${Q}`);
    assert.deepEqual(titles(world.items), ['Lake', 'Nowhere', 'Capital', 'North', 'Coast', 'Blank']);
    const inCity = await get(`tab=activities&country=TZ&city=${encodeURIComponent(`North ${stamp}`)}&q=${Q}`);
    assert.deepEqual(titles(inCity.items), ['North']);
    assert.ok(tzOnly.cities.some((c) => c.name === `North ${stamp}`), 'city counts still listed for a country');
  });
});

describe('sort=near', () => {
  test('closest first from the chosen city, other countries included, unknown distance last', async () => {
    const r = await get(`tab=activities&country=TZ&city=${encodeURIComponent(`Coast ${stamp}`)}&sort=near&q=${Q}`);
    // Blank's city has no coordinates, so it is placed by Kenya's own (1, 38: ~880 km).
    assert.deepEqual(titles(r.items), ['Coast', 'North', 'Capital', 'Blank', 'Lake', 'Nowhere']);
    const d = Object.fromEntries(r.items.map((c) => [c.title.replace(` ${Q}`, ''), c.distanceKm]));
    assert.equal(d.Coast, 0);
    assert.ok(Math.abs((d.North as number) - 472) < 30, String(d.North));
    assert.ok(Math.abs((d.Capital as number) - 667) < 30, String(d.Capital));
    assert.ok(Math.abs((d.Blank as number) - 877) < 30, String(d.Blank));
    assert.ok(Math.abs((d.Lake as number) - 1081) < 30, String(d.Lake));
    assert.equal(d.Nowhere, null);
    assert.ok(r.items.every((c, i, a) => i === 0 || (c.distanceKm ?? Infinity) >= (a[i - 1]!.distanceKm ?? Infinity)), 'never closer after farther');
    assert.ok(r.items.some((c) => c.countryCode === 'KE'), 'another country is included');
  });

  test('a city that is not in the City table is placed by the worldwide city list (GeoNames)', async () => {
    // Moshi is ~75 km from Arusha ("North"), far from the coast.
    const r = await get(`tab=activities&country=TZ&city=Moshi&sort=near&q=${Q}`);
    assert.deepEqual(titles(r.items).slice(0, 2), ['North', 'Capital']);
    assert.ok((r.items[0]!.distanceKm as number) < 120, String(r.items[0]!.distanceKm));
  });

  test('no city chosen: measured from the country', async () => {
    const r = await get(`tab=activities&country=KE&sort=near&q=${Q}`);
    // Blank sits on Kenya's own point (0 km); Nairobi ~290 km; then Tanzania.
    assert.deepEqual(titles(r.items), ['Blank', 'Capital', 'North', 'Coast', 'Lake', 'Nowhere']);
    assert.equal(r.items[0]!.distanceKm, 0);
  });

  test('no country at all: every distance is unknown and the default order is kept', async () => {
    const r = await get(`tab=activities&sort=near&q=${Q}`);
    assert.deepEqual(titles(r.items), ['Lake', 'Nowhere', 'Capital', 'North', 'Coast', 'Blank']);
    assert.ok(r.items.every((c) => c.distanceKm === null));
  });

  test('works on events too', async () => {
    const r = await get(`tab=events&country=KE&sort=near&q=${Q}`);
    assert.deepEqual(titles(r.items), ['Plain event', 'Featured event']);
  });
});

describe('exclude', () => {
  test('exclude=TZ: worldwide minus Tanzania', async () => {
    const r = await get(`tab=activities&exclude=TZ&q=${Q}`);
    assert.deepEqual(titles(r.items), ['Nowhere', 'Capital', 'Blank']);
    assert.ok(r.items.every((c) => c.countryCode !== 'TZ'));
  });
  test('an invalid code is ignored', async () => {
    const r = await get(`tab=activities&exclude=tanzania&q=${Q}`);
    assert.equal(r.items.length, 6);
  });
});

describe('demo rules unchanged', () => {
  test('with the preview switch off, demo rows stay out of near and worldwide lists', async () => {
    const was = envMod.env.previewIncludeDemos;
    envMod.env.previewIncludeDemos = false;
    try {
      for (const qs of [`country=TZ&sort=near`, `exclude=KE`, `country=TZ`]) {
        const r = await get(`tab=activities&${qs}&q=${Q}`);
        assert.ok(!r.items.some((c) => c.title.startsWith('Demo')), qs);
        assert.ok(r.items.every((c) => c.isDemo === false), qs);
      }
    } finally {
      envMod.env.previewIncludeDemos = was;
    }
  });
});
