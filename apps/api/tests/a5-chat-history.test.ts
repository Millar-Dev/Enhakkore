import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * A5: chat history pages never skip or repeat a message, even when several
 * messages share the same millisecond, in both directions.
 */
let api: Api;
const stamp = Date.now().toString(36);
let tokenA = '';
let conversationId = '';
let otherConversationMessage = '';
const sentIds: string[] = []; // oldest first, as stored

async function member(tag: string) {
  const r = await api.request('POST', '/auth/register', {
    body: { name: `Chat ${tag}`, email: `a5-${tag}-${stamp}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1993-03-03', username: `a5${tag}_${stamp}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}

// Time of the first burst of messages; later bursts are 1 s apart.
let base = 0;

before(async () => {
  api = await startApi();
  const a = await member('a');
  const b = await member('b');
  tokenA = a.token;
  const conversation = await prisma.conversation.create({
    data: {
      kind: 'DIRECT',
      title: 'A5 test',
      directKey: [a.id, b.id].sort().join(':'),
      requestStatus: 'ACCEPTED',
      requestedById: a.id,
      members: { create: [{ userId: a.id }, { userId: b.id }] },
    },
  });
  conversationId = conversation.id;
  // 23 messages in five bursts; every message in a burst has the same timestamp.
  base = Date.now() - 60_000;
  for (let i = 0; i < 23; i++) {
    const row = await prisma.message.create({
      data: { conversationId, userId: i % 2 ? b.id : a.id, body: `m${i}`, createdAt: new Date(base + Math.floor(i / 5) * 1000) },
    });
    sentIds.push(row.id);
  }
  // Stored order is (createdAt, id); ids are not guaranteed to rise within a burst.
  const stored = await prisma.message.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
  sentIds.splice(0, sentIds.length, ...stored.map((r) => r.id));

  const elsewhere = await prisma.conversation.create({ data: { kind: 'GROUP', title: 'Elsewhere' } });
  otherConversationMessage = (await prisma.message.create({ data: { conversationId: elsewhere.id, userId: a.id, body: 'x' } })).id;
});
after(async () => api.close());

const ids = (body: { items: { id: string }[] }) => body.items.map((m) => m.id);

describe('A5 gap-free chat history', () => {
  test('the newest page comes oldest-first with an exact "more" flag', async () => {
    const r = await api.request('GET', `/messages/${conversationId}?limit=5`, { token: tokenA });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(ids(r.body), sentIds.slice(-5));
    assert.equal(r.body.hasMore, true);
  });

  test('scrolling back with beforeId reaches every message once, in order', async () => {
    let page = await api.request('GET', `/messages/${conversationId}?limit=5`, { token: tokenA });
    const seen = [...ids(page.body)];
    while (page.body.hasMore) {
      page = await api.request('GET', `/messages/${conversationId}?limit=5&beforeId=${seen[0]}`, { token: tokenA });
      assert.equal(page.status, 200);
      seen.unshift(...ids(page.body));
    }
    assert.deepEqual(seen, sentIds);
    assert.equal(new Set(seen).size, 23);
  });

  test('catching up with afterId returns only newer messages, once each', async () => {
    let cursor = sentIds[3];
    const seen: string[] = [];
    for (;;) {
      const page = await api.request('GET', `/messages/${conversationId}?limit=4&afterId=${cursor}`, { token: tokenA });
      assert.equal(page.status, 200);
      seen.push(...ids(page.body));
      if (!page.body.hasMore) break;
      cursor = seen[seen.length - 1];
    }
    assert.deepEqual(seen, sentIds.slice(4));
    const latest = await api.request('GET', `/messages/${conversationId}?afterId=${sentIds[22]}`, { token: tokenA });
    assert.deepEqual(latest.body.items, []);
    assert.equal(latest.body.hasMore, false);
  });

  test('a message sent while catching up is picked up by the next catch-up', async () => {
    const before = await api.request('GET', `/messages/${conversationId}?afterId=${sentIds[22]}`, { token: tokenA });
    assert.equal(before.body.items.length, 0);
    const sent = await api.request('POST', `/messages/${conversationId}/messages`, { token: tokenA, body: { body: 'new one', clientId: `a5-${stamp}-new` } });
    assert.ok([200, 201].includes(sent.status), JSON.stringify(sent.body));
    const next = await api.request('GET', `/messages/${conversationId}?afterId=${sentIds[22]}`, { token: tokenA });
    assert.equal(next.body.items.length, 1);
    assert.equal(next.body.items[0].body, 'new one');
    // Resending with the same clientId never makes a second copy.
    await api.request('POST', `/messages/${conversationId}/messages`, { token: tokenA, body: { body: 'new one', clientId: `a5-${stamp}-new` } });
    const again = await api.request('GET', `/messages/${conversationId}?afterId=${sentIds[22]}`, { token: tokenA });
    assert.equal(again.body.items.length, 1);
  });

  test('the original date parameter still works for the website', async () => {
    const r = await api.request('GET', `/messages/${conversationId}?limit=50&before=${encodeURIComponent(new Date(base + 500).toISOString())}`, { token: tokenA });
    assert.equal(r.status, 200);
    assert.deepEqual(ids(r.body), sentIds.slice(0, 5));
  });

  test('a cursor from another chat, a malformed cursor, or both directions are refused', async () => {
    assert.equal((await api.request('GET', `/messages/${conversationId}?beforeId=${otherConversationMessage}`, { token: tokenA })).status, 404);
    assert.equal((await api.request('GET', `/messages/${conversationId}?afterId=${encodeURIComponent('bad id!')}`, { token: tokenA })).status, 422);
    assert.equal((await api.request('GET', `/messages/${conversationId}?afterId=${sentIds[1]}&beforeId=${sentIds[2]}`, { token: tokenA })).status, 422);
  });
});
