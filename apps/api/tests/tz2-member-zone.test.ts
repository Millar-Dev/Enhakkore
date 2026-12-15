import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { memberZone, useMemberZone, zoneCacheKey } from '../src/lib/memberZone';
import { prisma, startApi, type Api } from './helpers';

/**
 * Time-zone Phase 2: the member's saved zone, the device zone header, the
 * request helper and the caching rule for zone-dependent responses.
 */
let api: Api;
const stamp = Date.now().toString(36);
let token = '';
let userId = '';

before(async () => {
  api = await startApi();
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Saa Test', email: `tz-${stamp}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1990-03-01', username: `tz_${stamp}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  token = r.body.token;
  userId = r.body.user.id;
});
after(async () => api.close());

async function raw(path: string, headers: Record<string, string> = {}) {
  const response = await fetch(`${api.base}${path}`, { headers });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}

describe('saved time zone on the account', () => {
  test('a new member is automatic (null)', async () => {
    const r = await api.request('GET', '/auth/session', { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.timeZone, null);
  });

  test('a member can choose a zone, and it is normalised', async () => {
    const r = await api.request('PATCH', '/me', { token, body: { timeZone: 'europe/london' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.timeZone, 'Europe/London');
    const again = await api.request('GET', '/auth/session', { token });
    assert.equal(again.body.user.timeZone, 'Europe/London');
  });

  test('other profile edits leave the zone alone', async () => {
    const r = await api.request('PATCH', '/me', { token, body: { bio: 'Hello' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.timeZone, 'Europe/London');
  });

  test('fixed offsets, abbreviations, unknown zones and junk are refused with a field error; nothing is saved', async () => {
    for (const bad of ['+03:00', 'EAT', 'EST', 'GMT+3', 'Mars/Olympus', 'x'.repeat(100), '../../etc/passwd', 42]) {
      const r = await api.request('PATCH', '/me', { token, body: { timeZone: bad } });
      assert.equal(r.status, 422, `${String(bad)} → ${r.status}`);
      assert.equal(r.body.error.code, 'validation_error');
      assert.ok(r.body.error.fields.timeZone, `field error for ${String(bad)}`);
    }
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timeZone: true } });
    assert.equal(row.timeZone, 'Europe/London');
  });

  test('null returns to automatic', async () => {
    const r = await api.request('PATCH', '/me', { token, body: { timeZone: null } });
    assert.equal(r.status, 200);
    assert.equal(r.body.timeZone, null);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timeZone: true } });
    assert.equal(row.timeZone, null);
  });
});

describe('memberZone: saved zone → valid X-Time-Zone header → Africa/Dar_es_Salaam', () => {
  test('signed out, no header: Dar es Salaam (Tanzanian behaviour unchanged)', async () => {
    const r = await raw('/public/time-zone');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { timeZone: 'Africa/Dar_es_Salaam', source: 'default', device: null });
  });

  test('signed out, valid header: the device zone', async () => {
    const r = await raw('/public/time-zone', { 'X-Time-Zone': 'America/New_York' });
    assert.deepEqual(r.body, { timeZone: 'America/New_York', source: 'device', device: 'America/New_York' });
  });

  test('an invalid header is ignored, never trusted', async () => {
    for (const bad of ['+03:00', 'EAT', 'Bogus/Zone', 'Europe/London; DROP TABLE', '']) {
      const r = await raw('/public/time-zone', { 'X-Time-Zone': bad });
      assert.equal(r.status, 200, bad);
      assert.equal(r.body.timeZone, 'Africa/Dar_es_Salaam', bad);
      assert.equal(r.body.source, 'default', bad);
    }
  });

  test('signed in, automatic: the device header is used', async () => {
    await prisma.user.update({ where: { id: userId }, data: { timeZone: null } });
    const r = await raw('/public/time-zone', { Authorization: `Bearer ${token}`, 'X-Time-Zone': 'Asia/Tokyo' });
    assert.equal(r.body.timeZone, 'Asia/Tokyo');
    assert.equal(r.body.source, 'device');
  });

  test('signed in with a saved zone: the saved zone wins over the header', async () => {
    await prisma.user.update({ where: { id: userId }, data: { timeZone: 'Australia/Sydney' } });
    const r = await raw('/public/time-zone', { Authorization: `Bearer ${token}`, 'X-Time-Zone': 'Asia/Tokyo' });
    assert.equal(r.body.timeZone, 'Australia/Sydney');
    assert.equal(r.body.source, 'account');
    assert.equal(r.body.device, 'Asia/Tokyo');
  });

  test('a corrupt saved value (written outside the API) falls through to the header', async () => {
    await prisma.user.update({ where: { id: userId }, data: { timeZone: '+03:00' } });
    const r = await raw('/public/time-zone', { Authorization: `Bearer ${token}`, 'X-Time-Zone': 'Europe/London' });
    assert.equal(r.body.timeZone, 'Europe/London');
    await prisma.user.update({ where: { id: userId }, data: { timeZone: null } });
  });
});

describe('zone-dependent responses are never shared across zones', () => {
  test('the public response varies by X-Time-Zone, and stays publicly cacheable for anonymous visitors', async () => {
    const r = await raw('/public/time-zone', { 'X-Time-Zone': 'Europe/London' });
    const vary = (r.headers.get('vary') ?? '').toLowerCase();
    assert.ok(vary.split(/\s*,\s*/).includes('x-time-zone'), `Vary was "${vary}"`);
    assert.match(r.headers.get('cache-control') ?? '', /public/);
  });

  test('signed-in responses stay private', async () => {
    const r = await raw('/public/time-zone', { Authorization: `Bearer ${token}` });
    assert.match(r.headers.get('cache-control') ?? '', /private, no-store/);
    assert.ok((r.headers.get('vary') ?? '').toLowerCase().includes('x-time-zone'));
  });

  test('CORS preflight allows the header from the web app', async () => {
    const response = await fetch(`${api.base}/public/time-zone`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-time-zone' },
    });
    assert.ok(response.status < 300, String(response.status));
    assert.match((response.headers.get('access-control-allow-headers') ?? '').toLowerCase(), /x-time-zone/);
    assert.equal(response.headers.get('access-control-max-age'), '600');
  });

  test('useMemberZone marks any route it is used in, and in-memory cache keys keep zones apart', async () => {
    // A stand-alone route using the helper exactly as Phase 3 routes will.
    const app = express();
    const cache = new Map<string, string>();
    let computed = 0;
    app.get('/day', async (req, res) => {
      const zone = await useMemberZone(req, res);
      const key = zoneCacheKey('day', zone);
      if (!cache.has(key)) {
        computed++;
        cache.set(key, new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date('2026-12-14T22:30:00Z')));
      }
      res.json({ zone, day: cache.get(key) });
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const get = async (tz?: string) => {
        const response = await fetch(`${base}/day`, { headers: tz ? { 'X-Time-Zone': tz } : {} });
        return { vary: response.headers.get('vary'), body: (await response.json()) as any };
      };
      const ny = await get('America/New_York');
      const dar = await get();
      const ny2 = await get('America/New_York');
      assert.deepEqual(ny.body, { zone: 'America/New_York', day: '2026-12-14' });
      assert.deepEqual(dar.body, { zone: 'Africa/Dar_es_Salaam', day: '2026-12-15' });
      assert.deepEqual(ny2.body, ny.body);
      assert.equal(computed, 2);
      assert.match(ny.vary ?? '', /X-Time-Zone/i);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    assert.equal(zoneCacheKey('k', 'Europe/London'), 'k|tz=Europe/London');
  });

  test('memberZone resolves once per request', async () => {
    let lookups = 0;
    const original = prisma.user.findUnique;
    (prisma.user as any).findUnique = (...args: any[]) => {
      lookups++;
      return (original as any).apply(prisma.user, args);
    };
    try {
      const req = { auth: { id: userId }, get: () => undefined } as any;
      await memberZone(req);
      await memberZone(req);
      assert.equal(lookups, 1);
    } finally {
      (prisma.user as any).findUnique = original;
    }
  });
});
