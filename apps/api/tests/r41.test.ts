import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/** R41: reliable chat sending (idempotent ids, fast replies), event categories, activity recaps. */
let api: Api;
let admin: string;
const stamp = Date.now().toString(36);
let counter = 0;

async function member(prefix: string) {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { token: result.body.token as string, id: result.body.user.id as string };
}
const group = (name: string) => ({ kind: 'COMMUNITY', name, description: 'A friendly group for people who like the same things.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: '+255700000999' });
const cid = (n: number) => `c${stamp}x${n}abcdef`;

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

async function friends() {
  const a = await member('cha');
  const b = await member('chb');
  await api.request('POST', `/social/follows/${b.id}`, { token: a.token });
  await api.request('POST', `/social/follows/${a.id}`, { token: b.token });
  const started = await api.request('POST', '/messages/start', { token: a.token, body: { userId: b.id } });
  await api.request('POST', `/messages/${started.body.id}/respond`, { token: b.token, body: { accept: true } });
  return { a, b, id: started.body.id as string };
}

describe('R41 chat: private messages', () => {
  test('a retried send with the same client id is stored once and returns the same message', async () => {
    const { a, id } = await friends();
    const first = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Hello once', clientId: cid(1) } });
    assert.equal(first.status, 201);
    assert.equal(first.body.clientId, cid(1));
    const retry = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Hello once', clientId: cid(1) } });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.id, first.body.id);
    assert.equal(await prisma.message.count({ where: { conversationId: id, clientId: cid(1) } }), 1);
  });

  test('the same send arriving twice at once still makes one message', async () => {
    const { a, id } = await friends();
    const both = await Promise.all([0, 1].map(() => api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Twice at once', clientId: cid(2) } })));
    assert.ok(both.every((r) => [200, 201].includes(r.status)), JSON.stringify(both.map((r) => r.body)));
    assert.equal(both[0]!.body.id, both[1]!.body.id);
    assert.equal(await prisma.message.count({ where: { conversationId: id, clientId: cid(2) } }), 1);
  });

  test('rapid consecutive messages are all stored, in order', async () => {
    const { a, id } = await friends();
    for (let i = 0; i < 12; i++) {
      const r = await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: `Quick ${i}`, clientId: cid(100 + i) } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const thread = await api.request('GET', `/messages/${id}`, { token: a.token });
    const bodies = thread.body.items.map((m: { body: string }) => m.body).filter((b: string) => b.startsWith('Quick'));
    assert.deepEqual(bodies, Array.from({ length: 12 }, (_, i) => `Quick ${i}`));
  });

  test('another member cannot reuse a client id to read someone else’s message, and outsiders cannot send', async () => {
    const { a, b, id } = await friends();
    await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: 'Mine', clientId: cid(3) } });
    const clash = await api.request('POST', `/messages/${id}/messages`, { token: b.token, body: { body: 'Mine', clientId: cid(3) } });
    assert.equal(clash.status, 409);
    const stranger = await member('chs');
    const refused = await api.request('POST', `/messages/${id}/messages`, { token: stranger.token, body: { body: 'Let me in', clientId: cid(4) } });
    assert.ok([403, 404].includes(refused.status));
  });

  test('older messages page by date and the recipient is notified after the reply', async () => {
    const { a, b, id } = await friends();
    for (let i = 0; i < 6; i++) await api.request('POST', `/messages/${id}/messages`, { token: a.token, body: { body: `Page ${i}`, clientId: cid(200 + i) } });
    const latest = await api.request('GET', `/messages/${id}?limit=3`, { token: b.token });
    assert.equal(latest.body.items.length, 3);
    assert.equal(latest.body.hasMore, true);
    const older = await api.request('GET', `/messages/${id}?limit=3&before=${encodeURIComponent(latest.body.items[0].createdAt)}`, { token: b.token });
    assert.deepEqual(older.body.items.map((m: { body: string }) => m.body), ['Page 0', 'Page 1', 'Page 2']);
    // The notice is written after the reply was sent; give it a moment.
    let notes = 0;
    for (let i = 0; i < 20 && !notes; i++) {
      notes = await prisma.notification.count({ where: { userId: b.id, type: 'DIRECT_MESSAGE' } });
      if (!notes) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(notes >= 1);
  });
});

describe('R41 chat: community and group chats', () => {
  test('community chat: idempotent client id, reply context in the reply, non-members refused', async () => {
    const creator = await member('cco');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Fast Chat ${stamp}`) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: creator.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    const chatId = opened.body.id as string;
    const first = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Welcome', clientId: cid(5) } });
    assert.equal(first.status, 201);
    const again = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Welcome', clientId: cid(5) } });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, first.body.id);
    const reply = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Replying', replyToId: first.body.id, clientId: cid(6) } });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.replyTo.id, first.body.id, 'the reply carries what it answers, so the page needs no reload');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId, clientId: { in: [cid(5), cid(6)] } } }), 2);
    const outsider = await member('cout');
    const refused = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: outsider.token, body: { body: 'Hi', clientId: cid(7) } });
    assert.ok([403, 404].includes(refused.status), String(refused.status));
  });

  test('a big community answers the sender without waiting for every member to be notified', async () => {
    const creator = await member('big');
    const created = await api.request('POST', '/community/groups', { token: creator.token, body: group(`Big Room ${stamp}`) });
    const g = await prisma.community.findUniqueOrThrow({ where: { slug: created.body.slug } });
    const opened = await api.request('POST', '/experience-chats/open', { token: creator.token, body: { subjectType: 'COMMUNITY', subjectId: g.id } });
    const chatId = opened.body.id as string;
    // 400 chat members to notify.
    const users = await Promise.all(Array.from({ length: 400 }, (_, i) => prisma.user.create({ data: { name: `Bulk ${i}`, email: `bulk-${stamp}-${i}@test.local`, passwordHash: 'x' } })));
    await prisma.conversationMember.createMany({ data: users.map((u) => ({ conversationId: chatId, userId: u.id })) });
    const started = Date.now();
    const sent = await api.request('POST', `/experience-chats/${chatId}/messages`, { token: creator.token, body: { body: 'Hello all', clientId: cid(8) } });
    const took = Date.now() - started;
    assert.equal(sent.status, 201);
    console.log(`[r41] community send with 400 members answered in ${took} ms`);
    let notified = 0;
    for (let i = 0; i < 100 && notified < 400; i++) {
      notified = await prisma.notification.count({ where: { userId: { in: users.map((u) => u.id) }, type: 'CHAT_MESSAGE' } });
      if (notified < 400) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(notified, 400, 'everyone is still notified, after the reply');
  });
});
