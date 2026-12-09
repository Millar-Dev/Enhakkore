import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** Phone app support: public app settings (A1) and session renewal (A2). */
let api: Api;
const stamp = Date.now().toString(36);

before(async () => { api = await startApi(); });
after(async () => api.close());

async function member(n: number, remember = true) {
  const email = `renew-${stamp}-${n}@test.local`;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Renew Me', email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-03-02', username: `rn_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (remember) return { email, token: r.body.token as string, id: r.body.user.id as string };
  const login = await api.request('POST', '/auth/login', { body: { email, password: 'TestPass-123', remember: false } });
  assert.equal(login.status, 200);
  return { email, token: login.body.token as string, id: r.body.user.id as string };
}

describe('A1 app config', () => {
  test('is public and has safe defaults', async () => {
    const r = await api.request('GET', '/app/config');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.minimumVersion, { ios: '0.0.0', android: '0.0.0' });
    assert.equal(r.body.latestVersion, '0.0.0');
    assert.deepEqual(r.body.features, []);
    assert.equal(r.body.maintenance, null);
  });

  test('reads versions and features from the environment, ignoring bad values', async () => {
    const saved = { ...process.env };
    process.env.APP_MIN_VERSION_IOS = '1.2.0';
    process.env.APP_MIN_VERSION_ANDROID = 'not-a-version';
    process.env.APP_FEATURES = 'explore, Chats ,explore,bad feature!,nearby';
    process.env.APP_MAINTENANCE_MESSAGE = 'Back soon';
    try {
      const r = await api.request('GET', '/app/config');
      assert.deepEqual(r.body.minimumVersion, { ios: '1.2.0', android: '0.0.0' });
      assert.deepEqual(r.body.features, ['explore', 'chats', 'nearby']);
      assert.equal(r.body.maintenance, 'Back soon');
    } finally {
      for (const key of ['APP_MIN_VERSION_IOS', 'APP_MIN_VERSION_ANDROID', 'APP_FEATURES', 'APP_MAINTENANCE_MESSAGE']) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});

describe('A2 session renewal', () => {
  test('swaps a remembered member session for a new one and closes the old', async () => {
    const m = await member(1);
    const r = await api.request('POST', '/auth/session/renew', { token: m.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(typeof r.body.token === 'string' && r.body.token !== m.token);
    assert.ok(Date.parse(r.body.expiresAt) > Date.now() + 80 * 86_400_000);

    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401, 'old token is closed');
    const fresh = await api.request('GET', '/auth/session', { token: r.body.token });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.body.user.id, m.id);
    assert.equal(await prisma.session.count({ where: { userId: m.id, revokedAt: null } }), 1);
  });

  test('a closed token cannot be renewed again', async () => {
    const m = await member(2);
    assert.equal((await api.request('POST', '/auth/session/renew', { token: m.token })).status, 200);
    assert.equal((await api.request('POST', '/auth/session/renew', { token: m.token })).status, 401);
  });

  test('sessions that were not kept signed in are not renewed', async () => {
    const m = await member(3, false);
    const r = await api.request('POST', '/auth/session/renew', { token: m.token });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'renew_not_allowed');
  });

  test('team accounts are not renewed', async () => {
    const token = await api.login(ACCOUNTS.admin);
    const r = await api.request('POST', '/auth/session/renew', { token });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'renew_not_allowed');
  });

  test('needs a session', async () => {
    assert.equal((await api.request('POST', '/auth/session/renew')).status, 401);
  });
});
