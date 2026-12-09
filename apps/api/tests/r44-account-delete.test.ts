import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** Delete my account (required by the App Store and Play Store) and app device registration. */
let api: Api;
const stamp = Date.now().toString(36);

before(async () => { api = await startApi(); });
after(async () => api.close());

async function member(n: number) {
  const email = `del-${stamp}-${n}@test.local`;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Delete Me', email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username: `del_${stamp}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { email, token: r.body.token as string, id: r.body.user.id as string };
}

describe('R44 delete my account', () => {
  test('needs the right password and the word DELETE', async () => {
    const m = await member(1);
    assert.equal((await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'wrong-pass', confirm: 'DELETE' } })).status, 400);
    assert.equal((await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'TestPass-123', confirm: 'yes' } })).status, 422);
    const still = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(still.status, 'ACTIVE');
  });

  test('erases personal data, signs out everywhere, frees the email', async () => {
    const m = await member(2);
    assert.equal((await api.request('POST', '/me/devices', { token: m.token, body: { token: `fcm-token-${stamp}-abcdefghijklmnop`, platform: 'IOS' } })).status, 200);
    assert.equal(await prisma.deviceToken.count({ where: { userId: m.id } }), 1);

    const r = await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'TestPass-123', confirm: 'DELETE' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));

    const u = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.equal(u.status, 'DELETED');
    assert.equal(u.name, 'Deleted member');
    assert.equal(u.username, null);
    assert.equal(u.dateOfBirth, null);
    assert.notEqual(u.email, m.email);
    assert.equal(await prisma.deviceToken.count({ where: { userId: m.id } }), 0);
    assert.equal(await prisma.session.count({ where: { userId: m.id } }), 0);

    // The old token no longer works, and the old password cannot sign in.
    assert.notEqual((await api.request('GET', '/me', { token: m.token })).status, 200);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' } })).status, 401);
    // The email is free to join again.
    const again = await api.request('POST', '/auth/register', { body: { name: 'Back Again', email: m.email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10' } });
    assert.equal(again.status, 201, JSON.stringify(again.body));
  });

  test('the owner account cannot delete itself', async () => {
    const token = await api.login(ACCOUNTS.admin);
    const r = await api.request('POST', '/me/delete-account', { token, body: { password: 'Enhakkore2026!', confirm: 'DELETE' } });
    assert.equal(r.status, 403);
  });
});

describe('R44 app devices', () => {
  test('a phone token moves to whoever signs in on it, and can be removed', async () => {
    const a = await member(3);
    const b = await member(4);
    const token = `fcm-shared-${stamp}-abcdefghijklmnop`;
    await api.request('POST', '/me/devices', { token: a.token, body: { token, platform: 'ANDROID' } });
    await api.request('POST', '/me/devices', { token: b.token, body: { token, platform: 'ANDROID' } });
    const row = await prisma.deviceToken.findUniqueOrThrow({ where: { token } });
    assert.equal(row.userId, b.id);
    assert.equal((await api.request('POST', '/me/devices', { token: a.token, body: { token: 'short', platform: 'ANDROID' } })).status, 422);
    await api.request('POST', '/me/devices/remove', { token: b.token, body: { token } });
    assert.equal(await prisma.deviceToken.count({ where: { token } }), 0);
  });
});
