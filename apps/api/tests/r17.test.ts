import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setOsmFetch } from '../src/services/osm';
import { findFreePhotos } from '../src/services/placeImport';
import { DEMOS, LANDMARKS, runTanzaniaSeedOnce } from '../src/services/tanzaniaSeed';
import { prisma, startApi, type Api } from './helpers';

/**
 * R17: named wishlists (save, move, create, rename, delete), free photos found
 * on the server (Wikidata and nearby Commons, strictly matched), and Tanzania
 * landmarks + labelled demo listings that are only listed with a free photo.
 */
let api: Api;
const stamp = Date.now().toString(36).slice(-5);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const page = (title: string) => ({ title, imageinfo: [{ url: `https://upload.wikimedia.org/${encodeURIComponent(title)}`, thumburl: `https://upload.wikimedia.org/thumb/${encodeURIComponent(title)}`, descriptionurl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'A Photographer' } } }] });

before(async () => {
  setOsmFetch(async (input) => {
    const url = new URL(String(input));
    const q = url.searchParams;
    if (url.hostname === 'www.wikidata.org') {
      if (q.get('action') === 'wbgetclaims') return json({ claims: q.get('entity') === `Q9${stamp.length}` ? { P18: [{ mainsnak: { datavalue: { value: 'Wiki Hotel.jpg' } } }] } : {} });
      if (q.get('action') === 'wbsearchentities') {
        const s = q.get('search') ?? '';
        if (s === 'Serengeti National Park') return json({ search: [{ id: 'Q1000' }, { id: 'Q1001' }] });
        if (s === 'Ngorongoro Conservation Area') return json({ search: [{ id: 'Q2000' }] }); // no photo
        return json({ search: [] });
      }
      if (q.get('action') === 'wbgetentities') {
        return json({
          entities: {
            // Q1000 is in Kenya: must be ignored. Q1001 is the Tanzanian one.
            Q1000: { labels: { en: { value: 'Serengeti (Kenya)' } }, claims: { P17: [{ mainsnak: { datavalue: { value: { id: 'Q114' } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: 0, longitude: 0 } } } }], P18: [{ mainsnak: { datavalue: { value: 'Wrong.jpg' } } }] } },
            Q1001: { labels: { en: { value: `Serengeti National Park ${stamp}` } }, descriptions: { en: { value: 'national park in Tanzania' } }, claims: { P17: [{ mainsnak: { datavalue: { value: { id: 'Q924' } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: -2.33, longitude: 34.83 } } } }], P18: [{ mainsnak: { datavalue: { value: 'Serengeti.jpg' } } }] } },
            Q2000: { labels: { en: { value: 'Ngorongoro' } }, claims: { P17: [{ mainsnak: { datavalue: { value: { id: 'Q924' } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: -3.2, longitude: 35.5 } } } }] } },
          },
        });
      }
    }
    if (url.hostname === 'commons.wikimedia.org') {
      if (q.get('generator') === 'geosearch') return json({ query: { pages: { 1: page('File:Some other building.jpg'), 2: page(`File:Lakeview Guesthouse ${stamp} front.jpg`) } } });
      if (q.get('generator') === 'search') {
        const s = q.get('gsrsearch') ?? '';
        return json({ query: { pages: { 1: page('File:Tanzania map.jpg'), 2: page(`File:${s.replace(' filetype:bitmap', '')} photo.jpg`) } } });
      }
      const title = q.get('titles') ?? '';
      return json({ query: { pages: { 1: page(title) } } });
    }
    if (url.pathname.includes('interpreter')) return json({ elements: [] });
    return json({});
  });
  api = await startApi();
});
after(async () => {
  setOsmFetch(null);
  await api.close();
});

describe('wishlists', () => {
  test('first save goes to no list; creating a list saves into it; later saves go to the last list; change moves', async () => {
    const member = await api.register(`wish${stamp}`);
    const places = await prisma.place.findMany({ where: { status: 'PUBLISHED' }, take: 3, select: { id: true } });
    assert.ok(places.length >= 3);
    const [a, b, c] = places as [{ id: string }, { id: string }, { id: string }];

    const created = await api.request('POST', '/community/wishlists', { body: { name: 'Zanzibar trip', itemType: 'PLACE', itemId: a.id }, token: member.token });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const listId = created.body.wishlist.id;

    const second = await api.request('POST', '/community/saved', { body: { itemType: 'PLACE', itemId: b.id }, token: member.token });
    assert.equal(second.body.saved, true);
    assert.equal(second.body.wishlist.name, 'Zanzibar trip', 'goes to the most recently used list');

    const other = await api.request('POST', '/community/wishlists', { body: { name: 'Arusha' }, token: member.token });
    const moved = await api.request('POST', '/community/saved', { body: { itemType: 'PLACE', itemId: b.id, wishlistId: other.body.wishlist.id }, token: member.token });
    assert.equal(moved.body.saved, true);
    assert.equal(moved.body.wishlist.name, 'Arusha');

    const lists = await api.request('GET', '/community/wishlists', { token: member.token });
    const byName = Object.fromEntries(lists.body.items.map((l: { name: string; count: number }) => [l.name, l.count]));
    assert.deepEqual(byName, { 'Zanzibar trip': 1, Arusha: 1 });

    // Tapping a saved heart (no list given) removes it.
    await api.request('POST', '/community/saved', { body: { itemType: 'PLACE', itemId: c.id }, token: member.token });
    const off = await api.request('POST', '/community/saved', { body: { itemType: 'PLACE', itemId: c.id }, token: member.token });
    assert.equal(off.body.saved, false);

    const renamed = await api.request('PATCH', `/community/wishlists/${listId}`, { body: { name: 'Zanzibar 2027' }, token: member.token });
    assert.equal(renamed.status, 200);

    // Someone else cannot see, rename or use this member's list.
    const stranger = await api.register(`wish2${stamp}`);
    assert.equal((await api.request('PATCH', `/community/wishlists/${listId}`, { body: { name: 'x' }, token: stranger.token })).status, 404);
    const sneaky = await api.request('POST', '/community/saved', { body: { itemType: 'PLACE', itemId: a.id, wishlistId: listId }, token: stranger.token });
    assert.ok(sneaky.status === 404 || sneaky.body.wishlist?.id !== listId);

    const removed = await api.request('DELETE', `/community/wishlists/${listId}`, { token: member.token });
    assert.equal(removed.status, 200);
    const saved = await api.request('GET', '/community/saved', { token: member.token });
    assert.ok(!saved.body.some((i: { itemId: string }) => i.itemId === a.id), 'deleting a list removes what was saved in it');
  });
});

describe('free photos and Tanzania listings', () => {
  test('a nearby Commons photo is used only when its title names the place', async () => {
    const country = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    const category = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', name: 'Guesthouses' } });
    const make = (name: string) => prisma.place.create({ data: { slug: `${name.toLowerCase().replace(/\s+/g, '-')}`, name, categoryId: category.id, countryId: country.id, latitude: -6.8, longitude: 39.28, status: 'PUBLISHED', publishedAt: new Date(), featured: true } });
    const good = await make(`Lakeview Guesthouse ${stamp}`);
    const none = await make(`Hillside Inn ${stamp}`);
    await findFreePhotos(200);
    const g = await prisma.place.findUniqueOrThrow({ where: { id: good.id } });
    assert.match(g.coverImage ?? '', /Lakeview/);
    assert.match(g.imageCredit ?? '', /A Photographer/);
    const n = await prisma.place.findUniqueOrThrow({ where: { id: none.id } });
    assert.equal(n.coverImage, null, 'no photo of some other building');
    assert.ok(n.photoCheckedAt, 'checked once, not again every run');
  });

  test('landmarks are listed only when Wikidata places them in Tanzania with a photo; demos are labelled and not bookable', async () => {
    let r = await runTanzaniaSeedOnce(LANDMARKS.length + DEMOS.length);
    for (let i = 0; i < 3 && r.remaining > 0; i++) r = await runTanzaniaSeedOnce(LANDMARKS.length + DEMOS.length);
    assert.equal(r.error, null);
    const park = await prisma.place.findFirstOrThrow({ where: { wikidataId: 'Q1001' } });
    assert.equal(park.status, 'PUBLISHED');
    assert.equal(park.isDemo, false);
    assert.equal(park.latitude, -2.33);
    assert.match(park.coverImage ?? '', /Serengeti\.jpg/);
    assert.equal(await prisma.place.count({ where: { wikidataId: 'Q1000' } }), 0, 'the Kenyan match is ignored');
    assert.equal(await prisma.place.count({ where: { wikidataId: 'Q2000' } }), 0, 'never listed without a photo');

    const demos = await prisma.place.findMany({ where: { isDemo: true, name: { endsWith: '(demo)' } } });
    assert.ok(demos.length >= DEMOS.length - 1, `${demos.length} demos`);
    for (const d of demos) {
      assert.equal(d.bookingMode, 'NONE');
      assert.ok(d.coverImage && !/map/i.test(d.coverImage), 'maps and logos are never used as photos');
      assert.match(d.description ?? '', /DEMO listing/);
    }
    const list = await api.request('GET', '/public/places?section=STAYS&pageSize=60&sort=recent');
    assert.ok(list.body.items.some((p: { isDemo: boolean }) => p.isDemo), 'demo listings show in Explore (with their Demo badge)');

    // Running again adds nothing twice.
    const count = await prisma.place.count({ where: { isDemo: true } });
    await runTanzaniaSeedOnce(100);
    assert.equal(await prisma.place.count({ where: { isDemo: true } }), count);
  });
});
