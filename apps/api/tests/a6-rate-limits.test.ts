import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { addressBackstop, credentialAddressCeiling, credentialLimiter, perMemberLimiter } from '../src/middleware/rateLimits';

/**
 * A6: limits follow the member, not the shared mobile-network address.
 * A tiny app with small limits; `x-user` stands in for a signed-in member and
 * `x-forwarded-for` for the network address.
 */
let base = '';
let close: () => void = () => undefined;

before(async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(addressBackstop(8));
  app.use((req, _res, next) => {
    const id = req.header('x-user');
    if (id) (req as any).auth = { id, status: 'ACTIVE', role: 'TRAVELER' };
    next();
  });
  // Sign-in sits before the general limiter so only its own limits apply here.
  app.post('/login', credentialAddressCeiling(5), credentialLimiter(2), (_req, res) => res.json({ ok: true }));
  app.use(perMemberLimiter(3, 2));
  app.get('/x', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
after(() => close());

const hit = (path: string, ip: string, user?: string, body?: unknown) =>
  fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-forwarded-for': ip, 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.status);

describe('A6 per-member rate limits', () => {
  test('members sharing one address each get their own budget', async () => {
    const ip = '10.0.0.1';
    for (let i = 0; i < 3; i++) assert.equal(await hit('/x', ip, 'alice'), 200);
    assert.equal(await hit('/x', ip, 'alice'), 429, 'alice is over her own limit');
    assert.equal(await hit('/x', ip, 'bob'), 200, 'bob on the same network is unaffected');
  });

  test('visitors are still limited per address', async () => {
    const ip = '10.0.0.2';
    assert.equal(await hit('/x', ip), 200);
    assert.equal(await hit('/x', ip), 200);
    assert.equal(await hit('/x', ip), 429);
    assert.equal(await hit('/x', '10.0.0.3'), 200);
  });

  test('the address backstop stops a flood even with many accounts', async () => {
    const ip = '10.0.0.4';
    const statuses = [];
    for (let i = 0; i < 10; i++) statuses.push(await hit('/x', ip, `user-${i}`));
    assert.deepEqual(statuses.slice(0, 8), Array(8).fill(200));
    assert.deepEqual(statuses.slice(8), [429, 429]);
  });

  test('sign-in attempts count per address and account, with a ceiling per address', async () => {
    const ip = '10.0.0.5';
    assert.equal(await hit('/login', ip, undefined, { email: 'a@x.test' }), 200);
    assert.equal(await hit('/login', ip, undefined, { email: 'A@x.test ' }), 200);
    assert.equal(await hit('/login', ip, undefined, { email: 'a@x.test' }), 429, 'same account, same address');
    assert.equal(await hit('/login', ip, undefined, { email: 'b@x.test' }), 200, 'neighbour on the same network can still sign in');
    assert.equal(await hit('/login', ip, undefined, { email: 'c@x.test' }), 200);
    // 5 attempts so far from this address (including the refused one): the ceiling is reached.
    assert.equal(await hit('/login', ip, undefined, { email: 'd@x.test' }), 429, 'guessing across many accounts hits the address ceiling');
  });
});
