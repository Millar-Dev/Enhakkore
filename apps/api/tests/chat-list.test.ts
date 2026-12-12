import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

/**
 * The group chat list (GET /experience-chats) loads every chat in a few combined
 * lookups. Each row must still show the right chat, last message and unread count.
 */

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;
async function member(prefix: string) {
  n += 1;
  const r = await api.request('POST', '/auth/register', { body: { name: `${prefix} Person`, email: `${prefix}-${stamp}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1994-04-04', username: `${prefix}_${stamp}${n}`.slice(0, 20) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}

before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
});

describe('group chat list', () => {
  test('many communities: right last message and unread count on every row', async () => {
    const me = await member('reader');
    const other = await member('writer');
    const base = Date.now() - 60 * 60_000;
    const at = (minutes: number) => new Date(base + minutes * 60_000);
    // Twelve communities: some never opened, some read up to a point, some fully read, one with no messages.
    const plans = Array.from({ length: 12 }, (_, i) => ({ i, messages: i === 11 ? 0 : (i % 4) + 1, readAfter: i % 3 === 0 ? null : i % 3 === 1 ? 1 : 99 }));
    const expected = new Map<string, { unread: number; last: string | null }>();
    for (const plan of plans) {
      const community = await prisma.community.create({ data: { slug: `chatlist-${stamp}-${plan.i}`, name: `Chat list ${stamp} ${plan.i}`, kind: 'COMMUNITY', status: 'PUBLISHED', chatEnabled: true, members: { create: [{ userId: me.id, role: 'MEMBER', status: 'ACTIVE' }, { userId: other.id, role: 'MEMBER', status: 'ACTIVE' }] } } });
      const conversation = await prisma.conversation.create({ data: { subjectType: 'COMMUNITY', subjectId: community.id, title: community.name } });
      let last: string | null = null;
      let unread = 0;
      for (let m = 0; m < plan.messages; m += 1) {
        // Alternate authors: my own messages never count as unread.
        const mine = m === 1;
        const body = `c${plan.i} m${m} ${stamp}`;
        await prisma.message.create({ data: { conversationId: conversation.id, userId: mine ? me.id : other.id, body, createdAt: at(plan.i * 5 + m) } });
        last = body;
        const readUpTo = plan.readAfter === null ? null : at(plan.i * 5 + plan.readAfter - 1);
        if (!mine && (!readUpTo || at(plan.i * 5 + m) > readUpTo)) unread += 1;
      }
      if (plan.readAfter !== null) {
        await prisma.conversationMember.create({ data: { conversationId: conversation.id, userId: me.id, role: 'TRAVELER', lastReadAt: at(plan.i * 5 + plan.readAfter - 1) } });
      }
      expected.set(community.id, { unread, last });
    }

    const r = await api.request('GET', '/experience-chats', { token: me.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = (r.body.items as Array<{ subjectId: string; unreadCount: number; lastMessage: { body: string } | null; id: string | null }>).filter((row) => expected.has(row.subjectId));
    assert.equal(rows.length, 12, 'every community chat is listed');
    for (const row of rows) {
      const want = expected.get(row.subjectId)!;
      assert.ok(row.id, 'the chat id is filled in');
      assert.equal(row.lastMessage?.body ?? null, want.last, `last message for ${row.subjectId}`);
      assert.equal(row.unreadCount, want.unread, `unread count for ${row.subjectId}`);
    }
    // Newest conversation first; the empty one last.
    const order = rows.map((row) => row.lastMessage?.body ?? '');
    assert.ok(order[0].startsWith('c10 '), order.join(' | '));
    assert.equal(order[order.length - 1], '');
  });

  test('a pending join request is not listed as a chat', async () => {
    const me = await member('leaver');
    const live = await prisma.community.create({ data: { slug: `chatlist-live-${stamp}`, name: `Live ${stamp}`, kind: 'COMMUNITY', status: 'PUBLISHED', chatEnabled: true, members: { create: { userId: me.id, role: 'MEMBER', status: 'ACTIVE' } } } });
    const pending = await prisma.community.create({ data: { slug: `chatlist-pending-${stamp}`, name: `Pending ${stamp}`, kind: 'COMMUNITY', status: 'PUBLISHED', chatEnabled: true, members: { create: { userId: me.id, role: 'MEMBER', status: 'PENDING' } } } });
    const r = await api.request('GET', '/experience-chats', { token: me.token });
    const ids = (r.body.items as Array<{ subjectId: string; archived: boolean }>).filter((row) => !row.archived).map((row) => row.subjectId);
    assert.ok(ids.includes(live.id));
    assert.ok(!ids.includes(pending.id), 'a pending request is not a chat yet');
  });
});
