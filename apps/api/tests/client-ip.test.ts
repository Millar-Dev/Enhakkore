import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { clientIpFrom } from '../src/lib/clientIp';
import { ACCOUNTS, DEMO_PASSWORD, prisma, startApi, type Api } from './helpers';

/**
 * Sign-in records, sessions and IP-keyed limits must see the visitor's real
 * address. In production the security centre showed 10.19x.x.x (Render's own
 * network) for every sign-in, because `trust proxy = 1` trusted only one of the
 * proxies in front of the API. Addresses here are documentation ranges.
 */
describe('client IP from the proxy chain', () => {
  test('Render: private hops are skipped, the visitor is the first public address', () => {
    // visitor → Render edge (appends visitor) → internal hop (appends edge) → API (socket = last hop)
    assert.equal(clientIpFrom('10.201.4.9', '203.0.113.9, 10.194.182.155'), '203.0.113.9');
    assert.equal(clientIpFrom('::ffff:10.201.4.9', '203.0.113.9,10.194.182.155,10.17.0.3'), '203.0.113.9');
  });

  test('a forged X-Forwarded-For value from the visitor is never chosen', () => {
    // The visitor sends "1.2.3.4"; the proxies append the address they really saw.
    assert.equal(clientIpFrom('10.201.4.9', '1.2.3.4, 203.0.113.9, 10.194.182.155'), '203.0.113.9');
    assert.equal(clientIpFrom('10.201.4.9', '10.0.0.1, 203.0.113.9, 10.194.182.155'), '203.0.113.9', 'a forged private value is not reached');
  });

  test('Cloudflare in front: one edge hop is stepped past to the address Cloudflare received', () => {
    assert.equal(clientIpFrom('10.201.4.9', '198.51.100.20, 172.70.1.5, 10.194.0.7'), '198.51.100.20');
    assert.equal(clientIpFrom('10.201.4.9', '1.2.3.4, 198.51.100.20, 162.158.9.9, 10.194.0.7'), '198.51.100.20', 'only one edge hop, forged values left of it ignored');
    assert.equal(clientIpFrom('10.201.4.9', '2001:db8::5, 2606:4700::1, 10.194.0.7'), '2001:db8::5');
  });

  test('IPv6 visitors, ports and odd formatting', () => {
    assert.equal(clientIpFrom('10.201.4.9', '2001:DB8::5, 10.194.182.155'), '2001:db8::5');
    assert.equal(clientIpFrom('10.201.4.9', '203.0.113.9:51234, 10.194.182.155'), '203.0.113.9');
    assert.equal(clientIpFrom('10.201.4.9', '[2001:db8::5]:443, 10.194.182.155'), '2001:db8::5');
    assert.equal(clientIpFrom('10.201.4.9', ['203.0.113.9', '10.194.182.155']), '203.0.113.9', 'repeated headers');
  });

  test('a non-address in the chain stops the walk at the last real address', () => {
    assert.equal(clientIpFrom('10.201.4.9', 'unknown, 10.194.182.155'), '10.194.182.155');
    assert.equal(clientIpFrom('10.201.4.9', '203.0.113.9, garbage, 10.194.182.155'), '10.194.182.155');
  });

  test('a direct connection (no proxy) keeps the socket address', () => {
    assert.equal(clientIpFrom('203.0.113.9', '1.2.3.4'), '203.0.113.9', 'a public peer is the visitor; its header is ignored');
    assert.equal(clientIpFrom('127.0.0.1', undefined), '127.0.0.1');
    assert.equal(clientIpFrom('::ffff:127.0.0.1', ''), '127.0.0.1');
    assert.equal(clientIpFrom('::1', undefined), '::1');
  });
});

describe('sign-in records store the visitor address', () => {
  let api: Api;
  before(async () => {
    api = await startApi();
  });
  after(async () => {
    await api.close();
  });

  test('a sign-in through a Render-style proxy chain records the visitor, not the proxy', async () => {
    const res = await api.request('POST', '/auth/login', {
      body: { email: ACCOUNTS.grace, password: DEMO_PASSWORD },
      headers: { 'x-forwarded-for': '198.51.100.77, 10.194.182.155' },
    });
    assert.equal(res.status, 200);
    const event = await prisma.loginEvent.findFirst({ where: { email: ACCOUNTS.grace, success: true }, orderBy: { createdAt: 'desc' } });
    assert.equal(event?.ip, '198.51.100.77');
    const session = await prisma.session.findFirst({ where: { user: { email: ACCOUNTS.grace } }, orderBy: { createdAt: 'desc' } });
    assert.equal(session?.ip, '198.51.100.77', 'the active-sessions list shows the visitor too');
  });

  test('a failed sign-in records the visitor too', async () => {
    const res = await api.request('POST', '/auth/login', {
      body: { email: ACCOUNTS.grace, password: 'not-the-password' },
      headers: { 'x-forwarded-for': '198.51.100.78, 10.194.0.2' },
    });
    assert.equal(res.status, 401);
    const event = await prisma.loginEvent.findFirst({ where: { email: ACCOUNTS.grace, success: false }, orderBy: { createdAt: 'desc' } });
    assert.equal(event?.ip, '198.51.100.78');
  });
});
