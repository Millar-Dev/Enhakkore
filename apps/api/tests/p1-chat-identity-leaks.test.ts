import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma } from './helpers';
import { pushTestOutbox } from '../src/services/push';
import { eventually, harness, settle, type Harness, type Member } from './p1-child-helpers';

/**
 * P1 / A2-2: mixed-age group chats (routes/groupChats.ts) no longer name an under-16 outside the redacted
 * message list.
 *  - The "New messages" notification row and its push carry the author's name (and picture) only to
 *    recipients allowed to see them (the team, the organiser of a mixed-age space, the same category);
 *    everyone else gets "Member: …". Reply and mention alerts follow the same rule.
 *  - /resources redacts authors like the message list.
 *  - System notices (removal by a moderator) name nobody; the detail stays in the audit log. A message the
 *    safety filter holds leaves no trace in the chat; approved, it follows the same naming rules.
 *  - Reply previews (replyTo.author) are redacted per viewer, over REST, in the sender's own response and in
 *    the live copies.
 */
let h: Harness;
let admin = '';
let adminId = '';
let adult: Member;
let adultB: Member;
let kid: Member;
let kid2: Member;
let chatId = '';
let organiser: Member;
let activityId = '';
let activityChat = '';
let activityKid: Member;
let activityKid2: Member;
let activityAdult: Member;

const link = () => `/account/chats/${chatId}`;

async function post(token: string, id: string, body: Record<string, unknown>) {
  return h.api.request('POST', `/experience-chats/${id}/messages`, { token, body });
}

before(async () => {
  h = await harness('il');
  admin = await h.api.login(ACCOUNTS.admin);
  adminId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
  adult = await h.member('iladult', 30);
  adultB = await h.member('iladultb', 40);
  kid = await h.member('ilkid', 14);
  kid2 = await h.member('ilkidb', 13);
  // An approved mixed-age (official) community with members of both categories, and the team.
  const community = await prisma.community.create({ data: { slug: `p1-il-${Date.now().toString(36)}`, name: 'P1 Mixed Community', status: 'PUBLISHED', official: true, chatEnabled: true } });
  for (const m of [adult, adultB, kid, kid2]) await prisma.communityMember.create({ data: { communityId: community.id, userId: m.id, status: 'ACTIVE' } });
  for (const token of [adult.token, adultB.token, kid.token, kid2.token, admin]) {
    const opened = await h.api.request('POST', '/experience-chats/open', { token, body: { subjectType: 'COMMUNITY', subjectId: community.id } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    chatId = opened.body.id;
  }
  // A team-made (mixed-age) activity run by an adult organiser, for moderation notices.
  organiser = await h.member('ilorg', 35);
  activityKid = await h.member('ilactkid', 14);
  activityKid2 = await h.member('ilactkidb', 15);
  activityAdult = await h.member('ilactadult', 28);
  const activity = await prisma.activity.create({ data: { slug: `p1-il-act-${Date.now().toString(36)}`, title: 'P1 Football', description: 'Kick-about', organiserName: 'Organiser', organiserUserId: organiser.id, source: 'ADMIN', status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 5 * 86_400_000) } });
  activityId = activity.id;
  for (const m of [activityKid, activityKid2, activityAdult]) await prisma.activityParticipant.create({ data: { activityId, userId: m.id, status: 'APPROVED' } });
  for (const token of [organiser.token, activityKid.token, activityKid2.token, activityAdult.token]) {
    const opened = await h.api.request('POST', '/experience-chats/open', { token, body: { subjectType: 'ACTIVITY', subjectId: activityId } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    activityChat = opened.body.id;
  }
});
after(async () => h.close());

describe('A2-2 notifications', () => {
  test('REGRESSION (sec-final VULN CHAT_MESSAGE notification): an adult gets "Member: …" with no username or picture, row and push; the same category and the team get the name', async () => {
    await prisma.notification.deleteMany({ where: { link: link() } });
    pushTestOutbox.length = 0;
    const posted = await post(kid.token, chatId, { body: 'hello everyone' });
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    const rows = await eventually(async () => {
      const found = await prisma.notification.findMany({ where: { link: link(), type: 'CHAT_MESSAGE' } });
      return [adult.id, adultB.id, kid2.id, adminId].every((id) => found.some((n) => n.userId === id)) ? found : null;
    });
    assert.ok(rows, 'every member was notified');
    const of = (id: string) => rows!.find((n) => n.userId === id)!;
    for (const id of [adult.id, adultB.id]) {
      assert.ok(!of(id).body.includes(kid.username) && !of(id).title.includes(kid.username), `adult notification names the child: ${of(id).body}`);
      assert.equal(of(id).body, 'Member: hello everyone');
    }
    assert.ok(of(kid2.id).body.startsWith(`@${kid.username}:`), `same category sees the name: ${of(kid2.id).body}`);
    assert.ok(of(adminId).body.startsWith(`@${kid.username}:`), `the team sees the name: ${of(adminId).body}`);

    const pushes = await eventually(() => ([adult.id, kid2.id].every((id) => pushTestOutbox.some((p) => p.userId === id && p.link === link())) ? pushTestOutbox : null));
    assert.ok(pushes, 'pushes sent');
    const pushOf = (id: string) => pushes!.find((p) => p.userId === id && p.link === link())!;
    assert.ok(!JSON.stringify(pushOf(adult.id)).includes(kid.username), `adult push names the child: ${JSON.stringify(pushOf(adult.id))}`);
    assert.equal(pushOf(adult.id).icon ?? null, null, 'adult push carries no picture of the child');
    assert.ok(pushOf(kid2.id).body.includes(kid.username));
    assert.ok(String(pushOf(kid2.id).icon).includes(kid.username), 'same category push keeps the picture');
  });

  test('reply and mention alerts never name someone the recipient may not see; the same category still gets them', async () => {
    const kidMessage = await post(kid.token, chatId, { body: 'who is coming saturday' });
    assert.equal(kidMessage.status, 201);
    await prisma.notification.deleteMany({ where: { link: link() } });
    pushTestOutbox.length = 0;
    // An adult replies to the under-16: no personal "replied to you" naming the adult; the ordinary notice says "Member".
    const reply = await post(adult.token, chatId, { body: 'me', replyToId: kidMessage.body.id });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const kidNote = await eventually(() => prisma.notification.findFirst({ where: { userId: kid.id, link: link() } }));
    assert.ok(kidNote, 'the under-16 got the ordinary notice');
    assert.ok(!kidNote!.title.includes(adult.username) && !kidNote!.body.includes(adult.username), `${kidNote!.title} / ${kidNote!.body}`);
    // The same category: a mention reaches them personally, by name.
    const mention = await post(kid2.token, chatId, { body: `@${kid.username} are you in?` });
    assert.equal(mention.status, 201);
    const direct = await eventually(() => prisma.notification.findFirst({ where: { userId: kid.id, link: link(), title: { contains: 'mentioned you' } } }));
    assert.ok(direct && direct.title.startsWith(`@${kid2.username}`), 'same-category mention alert by name');
    // A member inside the pause after a change of category sees nobody by name, so is not named to either.
    const paused = await h.member('ilpaused', 22);
    await prisma.user.update({ where: { id: paused.id }, data: { ageCategoryChangedAt: new Date() } });
    const community = await prisma.conversation.findUniqueOrThrow({ where: { id: chatId } });
    await prisma.communityMember.create({ data: { communityId: community.subjectId!, userId: paused.id, status: 'ACTIVE' } });
    await prisma.conversationMember.create({ data: { conversationId: chatId, userId: paused.id } });
    await post(adultB.token, chatId, { body: `@${paused.username} hello` });
    const pausedNote = await eventually(() => prisma.notification.findFirst({ where: { userId: paused.id, link: link() } }));
    assert.ok(pausedNote);
    assert.ok(!pausedNote!.title.includes(adultB.username) && !pausedNote!.body.includes(adultB.username), `${pausedNote!.title} / ${pausedNote!.body}`);
  });
});

describe('A2-2 resources and reply previews', () => {
  test('REGRESSION (sec-final VULN /resources): shared resources redact the under-16 author for an adult, and still name them to the same category and the team', async () => {
    await prisma.message.create({ data: { conversationId: chatId, userId: kid.id, kind: 'DOCUMENT', body: 'my homework', attachments: '[]' } });
    const forAdult = await h.api.request('GET', `/experience-chats/${chatId}/resources`, { token: adult.token });
    assert.equal(forAdult.status, 200, JSON.stringify(forAdult.body));
    const doc = forAdult.body.items.find((x: { body: string }) => x.body === 'my homework');
    assert.equal(doc.author.id, '');
    assert.equal(doc.author.name, 'Member');
    assert.ok(!JSON.stringify(forAdult.body).includes(kid.id) && !JSON.stringify(forAdult.body).includes(kid.username));
    for (const token of [kid2.token, admin]) {
      const r = await h.api.request('GET', `/experience-chats/${chatId}/resources`, { token });
      assert.equal(r.body.items.find((x: { body: string }) => x.body === 'my homework').author.id, kid.id);
    }
  });

  test('reply previews: an adult replying to an under-16 sees "Member" in their own response, other adults get "Member" live and over REST, the same category sees the name', async () => {
    const adultSocket = await h.open(adultB.token);
    const kidSocket = await h.open(kid2.token);
    for (const s of [adultSocket, kidSocket]) assert.deepEqual(await h.join(s.s, chatId), { ok: true });
    const kidMessage = await post(kid.token, chatId, { body: 'anyone for chess' });
    const reply = await post(adult.token, chatId, { body: 'sure', replyToId: kidMessage.body.id });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.replyTo.author, 'Member', 'the sender\'s own response does not name the under-16');
    const copy = (s: typeof adultSocket) => eventually(() => s.events.find((e) => e.name === 'message:new' && e.payload.message.id === reply.body.id));
    const adultCopy = await copy(adultSocket);
    assert.equal(adultCopy!.payload.message.author.id, adult.id, 'adults see each other');
    assert.equal(adultCopy!.payload.message.replyTo.author, 'Member', 'live reply preview names the under-16 to an adult');
    const kidCopy = await copy(kidSocket);
    assert.equal(kidCopy!.payload.message.author.id, '', 'the adult author is not named to an under-16 live');
    assert.equal(kidCopy!.payload.message.replyTo.author, `@${kid.username}`, 'the same category sees whom it replies to');
    const list = await h.api.request('GET', `/experience-chats/${chatId}/messages`, { token: adultB.token });
    assert.equal(list.body.items.find((m: { id: string }) => m.id === reply.body.id).replyTo.author, 'Member');
  });
});

describe('A2-2 system notices', () => {
  test('a held message leaves no trace in the chat (no notice, REST or live); the held entry and the catch keep who it was; approved, it reaches the chat with the under-16 unnamed to adults', async () => {
    const adultSocket = await h.open(adultB.token);
    assert.deepEqual(await h.join(adultSocket.s, chatId), { ok: true });
    const before = await prisma.message.count({ where: { conversationId: chatId } });
    const caught = await post(kid.token, chatId, { body: 'send nudes please' });
    assert.equal(caught.status, 422);
    assert.equal(caught.body.error.code, 'held_for_review');
    assert.equal(await prisma.message.count({ where: { conversationId: chatId } }), before, 'nothing written to the chat, not even a notice');
    const hold = await prisma.moderationHold.findFirstOrThrow({ where: { surface: 'CHAT_MESSAGE', contextId: chatId, authorId: kid.id }, orderBy: { createdAt: 'desc' } });
    assert.equal(hold.status, 'PENDING');
    assert.equal(await prisma.moderationStrike.count({ where: { userId: kid.id, conversationId: chatId } }), 1, 'the catch keeps the sender');
    await settle(300);
    assert.ok(!adultSocket.events.some((e) => e.name === 'message:new' && JSON.stringify(e.payload).includes('send nudes')), 'nothing live');
    // A moderator approves it (a false positive): delivered as if just sent, with the usual naming rules.
    const approved = await h.api.request('POST', `/cc/content-moderation/holds/${hold.id}/approve`, { token: admin, body: {} });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const stored = await prisma.message.findUniqueOrThrow({ where: { id: approved.body.publishedId } });
    assert.equal(stored.userId, kid.id);
    const live = await eventually(() => adultSocket.events.find((e) => e.name === 'message:new' && e.payload.message.id === stored.id));
    assert.ok(live, 'the approved message is delivered live');
    assert.equal(live!.payload.message.author.id, '', 'the under-16 is not named to an adult live');
    assert.ok(!JSON.stringify(live!.payload).includes(kid.username));
    const list = await h.api.request('GET', `/experience-chats/${chatId}/messages`, { token: adult.token });
    const seen = list.body.items.find((m: { id: string }) => m.id === stored.id);
    assert.equal(seen.author.id, '');
  });

  test('removal by the organiser: the chat notice names nobody, the audit log keeps the detail, the organiser still sees every name', async () => {
    const adultSocket = await h.open(activityAdult.token);
    assert.deepEqual(await h.join(adultSocket.s, activityChat), { ok: true });
    const removed = await h.api.request('POST', `/experience-chats/${activityChat}/members/${activityKid.id}/remove`, { token: organiser.token, body: {} });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    const notice = await prisma.message.findFirstOrThrow({ where: { conversationId: activityChat, kind: 'SYSTEM' }, orderBy: { createdAt: 'desc' } });
    assert.equal(notice.body, 'A member was removed from the group chat.');
    const live = await eventually(() => adultSocket.events.find((e) => e.name === 'message:new' && e.payload.message.id === notice.id));
    assert.ok(live && !JSON.stringify(live.payload).includes(activityKid.username));
    const audit = await prisma.auditLog.findFirst({ where: { entityId: activityChat, summary: { contains: activityKid.username } } });
    assert.ok(audit, 'the audit log names the removed member');
    const forOrganiser = await h.api.request('GET', `/experience-chats/${activityChat}/messages`, { token: organiser.token });
    assert.equal(forOrganiser.status, 200);
    // Legitimate use: the organiser of a mixed-age activity still sees the under-16s by name.
    const msg = await post(activityKid2.token, activityChat, { body: 'see you there' });
    assert.equal(msg.status, 201);
    const again = await h.api.request('GET', `/experience-chats/${activityChat}/messages`, { token: organiser.token });
    assert.equal(again.body.items.find((m: { id: string }) => m.id === msg.body.id).author.id, activityKid2.id);
    await settle(100);
  });
});
