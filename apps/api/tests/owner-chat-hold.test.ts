/**
 * Owner decision (Final closure, approved): the sexual-content filter in community, group, activity,
 * event and trip chats holds a flagged message for a moderator instead of removing it, and never removes
 * a member automatically.
 *  - Held: not stored in the chat, no notice in the chat, nobody hears it live; the sender gets 422
 *    "held_for_review" with the waiting-for-review message and can see it under their held posts.
 *  - The team is told the queue has something in it (no message text in that alert).
 *  - Approved: delivered as if just sent (stored under the author, other members can read it).
 *  - Rejected: never delivered; the author is told.
 *  - Approval re-checks that the author may still post there.
 *  - Any number of catches removes nobody.
 *  - The word filter's master switch stays OFF throughout; the hold does not depend on it.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';
import { wordFilterIsOn } from '../src/services/contentModerationSettings';

let api: Api;
let admin = '';
const T = Date.now().toString(36);
type Who = { token: string; id: string };
let sender: Who, reader: Who;
let communityId = '';
let chatId = '';

const post = (who: Who, body: Record<string, unknown>) => api.request('POST', `/experience-chats/${chatId}/messages`, { token: who.token, body });
const latestHold = (authorId: string) => prisma.moderationHold.findFirstOrThrow({ where: { surface: 'CHAT_MESSAGE', contextId: chatId, authorId }, orderBy: { createdAt: 'desc' } });

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  sender = await api.register(`zch-s-${T}`);
  reader = await api.register(`zch-r-${T}`);
  const community = await prisma.community.create({ data: { slug: `zch-${T}`, name: `Hold test ${T}`, status: 'PUBLISHED', chatEnabled: true } });
  communityId = community.id;
  for (const m of [sender, reader]) await prisma.communityMember.create({ data: { communityId, userId: m.id, status: 'ACTIVE' } });
  for (const m of [sender, reader]) {
    const opened = await api.request('POST', '/experience-chats/open', { token: m.token, body: { subjectType: 'COMMUNITY', subjectId: communityId } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    chatId = opened.body.id;
  }
  assert.equal(await wordFilterIsOn(), false, 'the word filter master switch is OFF');
});
after(async () => {
  assert.equal(await wordFilterIsOn(), false, 'the word filter master switch is still OFF');
  await api.close();
});

describe('a flagged chat message waits for a moderator', () => {
  test('held: not in the chat, no notice; the sender is told it is waiting; it is in their held posts; the team is alerted without the text', async () => {
    const before = await prisma.message.count({ where: { conversationId: chatId } });
    const r = await post(sender, { body: `send nudes ${T}`, clientId: `zch-a-${T}` });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'held_for_review');
    assert.equal(r.body.error.message, 'Your chat message is waiting for a moderator to review it. It will appear once it is approved.');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId } }), before, 'nothing written to the chat');
    const hold = await latestHold(sender.id);
    assert.equal(hold.status, 'PENDING');
    // A retry with the same client id does not create a second held entry.
    assert.equal((await post(sender, { body: `send nudes ${T}`, clientId: `zch-a-${T}` })).status, 422);
    assert.equal(await prisma.moderationHold.count({ where: { surface: 'CHAT_MESSAGE', authorId: sender.id } }), 1);
    const listed = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: reader.token });
    assert.ok(!JSON.stringify(listed.body).includes('send nudes'), 'the other member cannot see it');
    const mine = await api.request('GET', '/me/held-posts', { token: sender.token });
    const row = mine.body.items.find((i: { id: string }) => i.id === hold.id);
    assert.equal(row?.surfaceLabel, 'Chat message');
    assert.equal(row?.status, 'PENDING');
    const authorNote = await prisma.notification.findFirst({ where: { userId: sender.id, dedupeKey: `held-post:${hold.id}:pending` } });
    assert.equal(authorNote?.title, 'Your chat message is waiting for review');
    const staffNote = await prisma.notification.findFirst({ where: { title: 'Chat messages are waiting for review' }, orderBy: { createdAt: 'desc' } });
    assert.ok(staffNote, 'the team is alerted');
    assert.ok(!staffNote!.body.includes('nudes'), 'the alert carries no message text');
  });

  test('the queue shows it to moderators as a chat message, with the chat it belongs to', async () => {
    const hold = await latestHold(sender.id);
    const q = await api.request('GET', '/cc/content-moderation/holds?surface=CHAT_MESSAGE', { token: admin });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    const item = q.body.items.find((i: { id: string }) => i.id === hold.id);
    assert.ok(item, 'in the queue');
    assert.equal(item.surfaceLabel, 'Chat message');
    assert.equal(item.context.label, `Hold test ${T}`);
    assert.equal(item.context.link, `/account/chats/${chatId}`);
    assert.equal(item.content.fields[0].label, 'Message');
    assert.equal(item.content.details.flag, 'The text looked sexual');
  });

  test('approved: delivered under the author, other members read it, the author is told it is live', async () => {
    const hold = await latestHold(sender.id);
    const ok = await api.request('POST', `/cc/content-moderation/holds/${hold.id}/approve`, { token: admin, body: {} });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const stored = await prisma.message.findUniqueOrThrow({ where: { id: ok.body.publishedId } });
    assert.equal(stored.userId, sender.id);
    assert.equal(stored.conversationId, chatId);
    const listed = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: reader.token });
    assert.ok(listed.body.items.some((m: { id: string }) => m.id === stored.id), 'the other member reads it');
    const live = await prisma.notification.findFirst({ where: { userId: sender.id, dedupeKey: `held-post:${hold.id}:decided` } });
    assert.equal(live?.title, 'Your chat message is now live');
    assert.equal(live?.link, `/account/chats/${chatId}`);
    // The original send, retried with its client id, now returns the delivered message.
    const replay = await post(sender, { body: `send nudes ${T}`, clientId: `zch-a-${T}` });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.id, stored.id);
  });

  test('rejected: never delivered; the author is told', async () => {
    assert.equal((await post(sender, { body: `porn link ${T}` })).status, 422);
    const hold = await latestHold(sender.id);
    const no = await api.request('POST', `/cc/content-moderation/holds/${hold.id}/reject`, { token: admin, body: { reason: 'SEXUAL' } });
    assert.equal(no.status, 200, JSON.stringify(no.body));
    assert.equal(await prisma.message.count({ where: { conversationId: chatId, body: { contains: `porn link ${T}` } } }), 0);
    const note = await prisma.notification.findFirst({ where: { userId: sender.id, dedupeKey: `held-post:${hold.id}:decided` } });
    assert.equal(note?.title, 'Your chat message was not published');
  });

  test('many catches remove nobody: still a member of the community and the chat, still able to post', async () => {
    for (let i = 0; i < 4; i++) assert.equal((await post(sender, { body: `xxx ${i} ${T}` })).status, 422);
    assert.ok((await prisma.moderationStrike.count({ where: { userId: sender.id, conversationId: chatId } })) >= 5, 'each catch kept in the history');
    assert.equal((await prisma.communityMember.findUniqueOrThrow({ where: { communityId_userId: { communityId, userId: sender.id } } })).status, 'ACTIVE');
    const seat = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: chatId, userId: sender.id } } });
    assert.ok(!seat.leftAt && !seat.bannedAt, 'still in the chat');
    assert.equal((await post(sender, { body: `all good, see you Saturday ${T}` })).status, 201);
  });

  test('approval checks again that the author may still post there: refused once they are removed', async () => {
    assert.equal((await post(reader, { body: `nsfw ${T}` })).status, 422);
    const hold = await latestHold(reader.id);
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: chatId, userId: reader.id } }, data: { leftAt: new Date(), bannedAt: new Date() } });
    const refused = await api.request('POST', `/cc/content-moderation/holds/${hold.id}/approve`, { token: admin, body: {} });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'cannot_publish');
    assert.equal((await prisma.moderationHold.findUniqueOrThrow({ where: { id: hold.id } })).status, 'PENDING', 'still waiting, so it can be rejected');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId, body: { contains: `nsfw ${T}` } } }), 0);
  });
});
