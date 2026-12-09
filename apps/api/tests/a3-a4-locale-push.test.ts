import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { pushDataFields, pushTestOutbox } from '../src/services/push';
import { notify } from '../src/services/notifications';
import { prisma, startApi, waitFor, type Api } from './helpers';

/** A3 (member language) and A4 (structured push data) for the phone app. */
let api: Api;
const stamp = Date.now().toString(36);
let token = '';
let userId = '';

before(async () => {
  api = await startApi();
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Lugha Test', email: `locale-${stamp}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1992-05-01', username: `lg_${stamp}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  token = r.body.token;
  userId = r.body.user.id;
});
after(async () => api.close());

describe('A3 member language', () => {
  test('English is the default for every member', async () => {
    const r = await api.request('GET', '/auth/session', { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.locale, 'en');
  });

  test('a member can choose an offered language and it is saved on the account', async () => {
    const r = await api.request('PATCH', '/me', { token, body: { locale: 'sw' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.locale, 'sw');
    const again = await api.request('GET', '/auth/session', { token });
    assert.equal(again.body.user.locale, 'sw');
    const back = await api.request('PATCH', '/me', { token, body: { locale: 'en' } });
    assert.equal(back.body.locale, 'en');
  });

  test('languages that are not offered are refused and nothing changes', async () => {
    const r = await api.request('PATCH', '/me', { token, body: { locale: 'xx' } });
    assert.equal(r.status, 422);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { locale: true } });
    assert.equal(row.locale, 'en');
  });

  test('phones can register with their language and app version; both stay optional', async () => {
    const t1 = `tok-${stamp}-aaaaaaaaaaaaaaaaaaaaaaaa`;
    const t2 = `tok-${stamp}-bbbbbbbbbbbbbbbbbbbbbbbb`;
    assert.equal((await api.request('POST', '/me/devices', { token, body: { token: t1, platform: 'ANDROID', locale: 'sw', appVersion: '0.1.0' } })).status, 200);
    assert.equal((await api.request('POST', '/me/devices', { token, body: { token: t2, platform: 'IOS' } })).status, 200, 'older apps without the new fields still work');
    const rows = await prisma.deviceToken.findMany({ where: { token: { in: [t1, t2] } }, orderBy: { token: 'asc' } });
    assert.deepEqual(rows.map((d) => [d.locale, d.appVersion]), [['sw', '0.1.0'], [null, null]]);
    assert.equal((await api.request('POST', '/me/devices', { token, body: { token: t1, platform: 'ANDROID', appVersion: 'banana' } })).status, 422);
  });
});

describe('A4 structured push data', () => {
  test('keeps the link and adds only the fields that are set, as strings', () => {
    assert.deepEqual(pushDataFields({ link: '/chats', tag: 'n1', data: { type: 'CHAT_MESSAGE', id: 'c1', notificationId: 'n1' } }), {
      link: '/chats', tag: 'n1', type: 'CHAT_MESSAGE', id: 'c1', notificationId: 'n1',
    });
    assert.deepEqual(pushDataFields({}), { link: '/account/notifications' });
  });

  test('notifications send type, id and notification id with the push', async () => {
    pushTestOutbox.length = 0;
    const created = await notify({ userId, type: 'FRIEND_REQUEST', title: 'New friend request', body: 'Test', link: '/chats?tab=requests', entityId: 'conn-123' });
    assert.ok(created);
    const sent = await waitFor(() => pushTestOutbox.find((p) => p.userId === userId));
    assert.equal(sent.link, '/chats?tab=requests');
    assert.deepEqual(sent.data, { type: 'FRIEND_REQUEST', id: 'conn-123', notificationId: created!.id });
  });
});
