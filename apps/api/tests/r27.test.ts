import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R27: location on Get Started, "around you" on the home page, community requests (gaming, worldwide), plain community names. */
let api: Api;
let admin: string;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

describe('R27 sign-up and around you', () => {
  test('an account is created without a country; the country is chosen afterwards on Get Started', async () => {
    const r = await api.request('POST', '/auth/register', { body: { name: 'No Country', email: `nocountry-${Date.now()}@test.local`, password: 'TestPass-123', accountType: 'TRAVELER', acceptedTerms: true, dateOfBirth: '1995-05-10' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const none = await api.request('GET', '/public/xp/around-me', { token: r.body.token });
    assert.equal(none.body.place, null);
    const near = await api.request('GET', '/public/geo/nearest?lat=-3.3869&lng=36.6830');
    assert.equal(near.status, 200);
    assert.equal(near.body.country, 'TZ');
    const saved = await api.request('PATCH', '/me', { token: r.body.token, body: { country: 'Tanzania', city: near.body.city.name } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const around = await api.request('GET', '/public/xp/around-me', { token: r.body.token });
    assert.equal(around.body.place.code, 'TZ');
  });

  test('visitors get no place; members get activities in their country, their city first', async () => {
    const visitor = await api.request('GET', '/public/xp/around-me');
    assert.equal(visitor.status, 200);
    assert.equal(visitor.body.place, null);
    assert.deepEqual(visitor.body.items, []);

    const m = await api.register('r27around');
    const r = await api.request('GET', '/public/xp/around-me', { token: m.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.place.country, 'Tanzania');
    assert.equal(r.body.place.code, 'TZ');
    assert.ok(Array.isArray(r.body.items) && r.body.items.length <= 12);
    const city = r.body.place.city as string | null;
    if (city && r.body.inCity > 0) {
      const firstOther = r.body.items.findIndex((i: { city: string | null }) => i.city !== city);
      if (firstOther >= 0) assert.ok(r.body.items.slice(firstOther).every((i: { city: string | null }) => i.city !== city), 'city items come first');
    }
  });
});

describe('R27 community requests', () => {
  test('a member requests a worldwide game community; the team accepts and it is created worldwide', async () => {
    const m = await api.register('r27req');
    const name = `Request Test ${Date.now()}`;
    const sent = await api.request('POST', '/community/xp/suggestions', { token: m.token, body: { section: 'GAMING', interest: 'GTA 6', name, countryCode: 'WORLD', reason: 'Lots of us play online together every night.' } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const note = await prisma.notification.findFirst({ where: { title: `Community request: ${name}` } });
    assert.ok(note, 'the team is notified');
    const list = await api.request('GET', '/cc/xp/suggestions?status=PENDING', { token: admin });
    const row = list.body.items.find((s: { name: string }) => s.name === name);
    assert.ok(row);
    assert.equal(row.country, null);
    const ok = await api.request('POST', `/cc/xp/suggestions/${row.id}`, { token: admin, body: { decision: 'ACCEPT' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const c = await prisma.community.findFirstOrThrow({ where: { name } , include: { category: true } });
    assert.equal(c.scope, 'GLOBAL');
    assert.equal(c.countryId, null);
    assert.equal(c.category?.kind, 'GAME');
  });
});

describe('R27 names', () => {
  test('no community is named after Enhakkore, and GTA 6 is one of the games', async () => {
    assert.equal(await prisma.community.count({ where: { name: { startsWith: 'Enhakkore ' } } }), 0);
    const gta = await prisma.category.findFirst({ where: { kind: 'GAME', name: 'GTA 6' } });
    assert.ok(gta);
  });
});
