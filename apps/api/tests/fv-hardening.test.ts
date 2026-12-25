/**
 * Final closure, small hardening items:
 *  - Sign-in tokens are accepted only with the algorithm the server signs with (HS256).
 *  - Experience banner errors show their words, not an internal code.
 *  - A badly encoded address (a stray % in a link) is a bad request, not a server error.
 *  - Club badges (addresses from TheSportsDB's community-edited data) are not fetched from private hosts.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { env } from '../src/env';
import { setClubsFetch, storeLogo } from '../src/services/worldClubs';
import { ACCOUNTS, startApi, type Api } from './helpers';

let api: Api;
let admin = '';

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => {
  await api.close();
});

describe('final closure hardening', () => {
  test('a sign-in token signed with another algorithm is refused', async () => {
    const member = await api.register('fvjwt');
    assert.equal((await api.request('GET', '/me/theme', { token: member.token })).status, 200);
    const payload = jwt.decode(member.token) as Record<string, unknown>;
    delete payload.exp;
    delete payload.iat;
    const other = jwt.sign(payload, env.jwtSecret, { algorithm: 'HS512', expiresIn: 600 });
    assert.equal((await api.request('GET', '/me/theme', { token: other })).status, 401);
  });

  test('banner errors carry their message', async () => {
    const res = await api.request('POST', '/cc/experience-banners/NOPE/next', { token: admin });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.message, 'Unknown category.');
  });

  test('a badly encoded address is a bad request, not a server error', async () => {
    const origin = api.base.replace(/\/api$/, '');
    const upload = await fetch(`${origin}/uploads/broken-%E0%A4%A.png`);
    assert.equal(upload.status, 400);
    const place = await api.request('GET', '/public/places/broken-%E0%A4%A');
    assert.equal(place.status, 400);
    assert.equal(place.body.error.message, 'That address is not valid.');
  });

  test('club badges are not fetched from a private address', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } }).png().toBuffer();
    let asked = 0;
    const server = http.createServer((_req, res) => {
      asked += 1;
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      setClubsFetch(null);
      const { port } = server.address() as AddressInfo;
      const stored = await storeLogo(`http://127.0.0.1:${port}/badge.png`, `fv-private-${Date.now().toString(36)}`);
      assert.equal(stored, null);
      assert.equal(asked, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
