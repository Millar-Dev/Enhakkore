import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma } from './helpers';
import { pushTestOutbox } from '../src/services/push';
import { eventually, harness, settle, type Harness, type Member } from './p1-child-helpers';

/**
 * Follow-up to A2-1: members who hid their profile (profileVisibility HIDDEN) in trip group chats.
 *
 * The owner's rule: a hidden member's identity is never exposed to other travellers; the organiser and
 * authorised staff keep what they need to run the trip; the hidden member sees themselves.
 *
 * Before: only the members list anonymised hidden profiles. Their messages (list, inbox row, pinned,
 * documents), the live message:new copies, the typing signal and the safety-filter notice written in their
 * name all named them (with id and picture) to every same-category traveller.
 *
 * One test per channel. In each: a fellow traveller (same age category, so the age rule alone would name
 * them) sees "Member" with no id; the organiser and staff see the name; the hidden member sees themself.
 * Channels the trip chat does not have (reply previews, @-mention notices, presence, join/removal notices
 * naming a member, message search) are checked to stay absent.
 */
let h: Harness;
let organiser = '';
let organiserId = '';
let admin = '';
let adminId = '';
let conversationId = '';
let hidden: Member;
let fellow: Member;
let tripId = '';
let departureId = '';
let ownHost = '';

const post = (token: string, body: Record<string, unknown>) => h.api.request('POST', `/conversations/${conversationId}/messages`, { token, body });
const secretsOf = (m: Member) => [m.id, m.name, m.username, `${m.username}.jpg`];
function assertNoLeak(label: string, value: unknown) {
  const text = JSON.stringify(value);
  for (const secret of secretsOf(hidden)) assert.ok(!text.includes(secret), `${label} leaks ${secret}`);
}
async function seat(m: { id: string }, role = 'TRAVELER') {
  await prisma.conversationMember.create({ data: { conversationId, userId: m.id, role } });
  if (role === 'TRAVELER') await prisma.booking.create({ data: { reference: `P1H-${m.id.slice(-8)}`.toUpperCase(), tripId, tripDateId: departureId, userId: m.id, status: 'CONFIRMED', paymentStatus: 'APPROVED', tripAmount: 1000, totalAmount: 1000 } });
}

before(async () => {
  h = await harness('th');
  organiser = await h.api.login(ACCOUNTS.organizer);
  admin = await h.api.login(ACCOUNTS.admin);
  organiserId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer } })).id;
  adminId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } })).id;
  // A fresh departure of the organiser's trip, with its own trip group.
  const trip = await prisma.trip.findFirstOrThrow({ where: { organizer: { userId: organiserId } } });
  tripId = trip.id;
  const start = new Date(Date.now() + 20 * 86_400_000);
  const dep = await prisma.tripDate.create({ data: { tripId, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 20, seatsBooked: 0, status: 'OPEN' } });
  departureId = dep.id;
  const conversation = await prisma.conversation.create({ data: { tripDateId: dep.id, title: `${trip.title} (hidden test)`, members: { create: { userId: organiserId, role: 'ORGANIZER' } } } });
  conversationId = conversation.id;
  hidden = await h.member('triphid', 30);
  fellow = await h.member('tripfel', 32);
  await prisma.user.update({ where: { id: hidden.id }, data: { profileVisibility: 'HIDDEN' } });
  await seat(hidden);
  await seat(fellow);
  await seat({ id: adminId }, 'ADMIN'); // the team member watching the live channel
  ownHost = new URL(h.api.base).host;
});
after(async () => h.close());

describe('trip chat hidden profiles, per channel', () => {
  test('message list and author fields (and the inbox row)', async () => {
    const sent = await post(hidden.token, { body: 'hello from a hidden profile' });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.author.id, hidden.id, 'the sender sees themself in their own reply');

    const forFellow = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: fellow.token });
    const seen = forFellow.body.items.find((m: { id: string }) => m.id === sent.body.id);
    assert.deepEqual({ id: seen.author.id, name: seen.author.name, avatarUrl: seen.author.avatarUrl, anonymous: seen.author.anonymous }, { id: '', name: 'Member', avatarUrl: null, anonymous: true });
    assertNoLeak('fellow message list', forFellow.body);
    const inbox = await h.api.request('GET', '/conversations', { token: fellow.token });
    assertNoLeak('fellow inbox row', inbox.body.items.find((c: { id: string }) => c.id === conversationId));

    for (const [label, token] of [['organiser', organiser], ['staff', admin], ['hidden member', hidden.token]] as const) {
      const list = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token });
      assert.equal(list.status, 200, `${label}: ${JSON.stringify(list.body)}`);
      const named = list.body.items.find((m: { id: string }) => m.id === sent.body.id);
      assert.equal(named.author.id, hidden.id, `${label} sees the author`);
      assert.equal(named.author.name, hidden.name);
    }
  });

  test('member list / participants', async () => {
    const forFellow = await h.api.request('GET', `/conversations/${conversationId}`, { token: fellow.token });
    assert.equal(forFellow.status, 200);
    assert.ok(forFellow.body.members.some((m: { anonymous?: boolean; name: string }) => m.anonymous && m.name === 'Member'), 'listed anonymously');
    assert.ok(forFellow.body.members.some((m: { id: string }) => m.id === fellow.id), 'the fellow sees themself');
    assertNoLeak('fellow members list', forFellow.body.members);
    for (const [label, token] of [['organiser', organiser], ['staff', admin], ['hidden member', hidden.token]] as const) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token });
      const listed = view.body.members.find((m: { id: string }) => m.id === hidden.id);
      assert.ok(listed, `${label} sees the hidden member listed`);
      assert.equal(listed.name, hidden.name);
    }
  });

  test('pinned items and resources (attachments: uploader names)', async () => {
    const doc = await post(hidden.token, { kind: 'DOCUMENT', body: 'visa checklist', attachments: [`http://${ownHost}/api/uploads/p1h-visa.pdf`] });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    assert.equal((await h.api.request('POST', `/conversations/${conversationId}/messages/${doc.body.id}/pin`, { token: organiser })).status, 200);
    const forFellow = await h.api.request('GET', `/conversations/${conversationId}`, { token: fellow.token });
    const document = forFellow.body.documents.find((m: { id: string }) => m.id === doc.body.id);
    const pinned = forFellow.body.pinned.find((m: { id: string }) => m.id === doc.body.id);
    assert.ok(document && pinned);
    assert.equal(document.author.name, 'Member');
    assert.equal(pinned.author.name, 'Member');
    assertNoLeak('fellow documents and pinned', { documents: forFellow.body.documents, pinned: forFellow.body.pinned });
    for (const [label, token] of [['organiser', organiser], ['staff', admin], ['hidden member', hidden.token]] as const) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token });
      assert.equal(view.body.documents.find((m: { id: string }) => m.id === doc.body.id).author.id, hidden.id, `${label}: uploader named`);
      assert.equal(view.body.pinned.find((m: { id: string }) => m.id === doc.body.id).author.id, hidden.id, `${label}: pinned author named`);
    }
  });

  test('live channel: message:new and typing; nothing in any socket event names them (no presence events either)', async () => {
    const [lf, lo, la, lh] = [await h.open(fellow.token), await h.open(organiser), await h.open(admin), await h.open(hidden.token)];
    for (const l of [lf, lo, la, lh]) assert.deepEqual(await h.join(l.s, conversationId), { ok: true });
    const sent = await post(hidden.token, { body: 'live from the hidden seat' });
    assert.equal(sent.status, 201);
    const copyFor = (l: typeof lf) => eventually(() => l.events.find((e) => e.name === 'message:new' && e.payload?.message?.id === sent.body.id)?.payload.message);
    const fellowCopy = await copyFor(lf);
    assert.ok(fellowCopy, 'the fellow receives the message');
    assert.equal(fellowCopy.author.id, '');
    assert.equal(fellowCopy.author.name, 'Member');
    for (const [label, l] of [['organiser', lo], ['staff', la], ['hidden member', lh]] as const) {
      const copy = await copyFor(l);
      assert.equal(copy?.author.id, hidden.id, `${label}: live copy names the author`);
    }

    const ack = await lh.s.timeout(4000).emitWithAck('conversation:typing', conversationId);
    assert.deepEqual(ack, { ok: true });
    const typingFor = (l: typeof lf) => eventually(() => l.events.find((e) => e.name === 'conversation:typing' && e.payload?.conversationId === conversationId)?.payload);
    const fellowTyping = await typingFor(lf);
    assert.ok(fellowTyping, 'the fellow sees that someone is typing');
    assert.equal(fellowTyping.userId, '', 'but not who');
    for (const [label, l] of [['organiser', lo], ['staff', la]] as const) assert.equal((await typingFor(l))?.userId, hidden.id, `${label}: typing names them`);
    await settle(300);
    assertNoLeak('every socket event the fellow received', lf.events);
    assert.ok(!lf.events.some((e) => /presence|online/i.test(e.name)), 'no presence events');
    for (const l of [lf, lo, la, lh]) l.s.close();
  });

  test('push and in-app notifications name nobody, for every recipient', async () => {
    const link = `/account/groups/${conversationId}`;
    await prisma.notification.deleteMany({ where: { link } });
    pushTestOutbox.length = 0;
    const posted = await post(hidden.token, { body: 'meet at the gate' });
    assert.equal(posted.status, 201);
    const rows = await eventually(async () => {
      const found = await prisma.notification.findMany({ where: { link } });
      return found.some((n) => n.userId === fellow.id) && found.some((n) => n.userId === organiserId) ? found : null;
    });
    assert.ok(rows, 'members were notified');
    assertNoLeak('in-app notifications', rows!.map((n) => ({ title: n.title, body: n.body })));
    await settle(200);
    assertNoLeak('push notifications', pushTestOutbox.filter((p) => p.link === link));
  });

  test('@-mentions and reply previews: the trip chat creates neither (no notice names the hidden member)', async () => {
    const link = `/account/groups/${conversationId}`;
    await prisma.notification.deleteMany({ where: { link } });
    const mention = await post(fellow.token, { body: `@${hidden.username} are you coming?`, replyToId: 'x'.repeat(20) });
    assert.equal(mention.status, 201, JSON.stringify(mention.body));
    assert.equal(mention.body.replyTo, undefined, 'no reply preview');
    const reply = await post(hidden.token, { body: `@${fellow.username} yes`, replyToId: mention.body.id });
    assert.equal(reply.status, 201);
    const list = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: fellow.token });
    for (const m of list.body.items) assert.equal(m.replyTo, undefined);
    await settle(300);
    const forFellow = await prisma.notification.findMany({ where: { userId: fellow.id } });
    assertNoLeak("the fellow's notifications", forFellow.map((n) => ({ title: n.title, body: n.body })));
  });

  test('safety-filter notice written in their name; join and removal notices', async () => {
    const r = await post(hidden.token, { body: 'send nudes' });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    const notice = await prisma.message.findFirstOrThrow({ where: { conversationId, kind: 'SYSTEM', userId: hidden.id }, orderBy: { createdAt: 'desc' } });
    const forFellow = await h.api.request('GET', `/conversations/${conversationId}/messages?limit=100`, { token: fellow.token });
    const seen = forFellow.body.items.find((m: { id: string }) => m.id === notice.id);
    assert.ok(seen, 'the notice is shown');
    assert.equal(seen.author.id, '');
    // (Only the notice: earlier messages include text a traveller typed themselves, such as an @username.)
    assertNoLeak('fellow notice', seen);
    for (const [label, token] of [['organiser', organiser], ['staff', admin], ['hidden member', hidden.token]] as const) {
      const list = await h.api.request('GET', `/conversations/${conversationId}/messages?limit=100`, { token });
      assert.equal(list.body.items.find((m: { id: string }) => m.id === notice.id).author.id, hidden.id, `${label}: notice author named`);
    }
    // Joining (a confirmed booking) and removal write no notice naming a member.
    const other = await h.member('tripjoin', 33);
    await seat(other);
    const removed = await h.api.request('POST', `/conversations/${conversationId}/members/${other.id}/remove`, { token: organiser, body: { reason: 'test removal of a traveller' } });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    const notices = await prisma.message.findMany({ where: { conversationId, kind: 'SYSTEM' } });
    for (const n of notices) assert.ok(!n.body.includes(hidden.username) && !n.body.includes(hidden.name) && !n.body.includes(other.username), n.body);
  });

  test('search: a fellow traveller cannot find the hidden member; message search does not cover trip chats', async () => {
    const people = await h.api.request('GET', `/social/players?q=${encodeURIComponent(hidden.username)}`, { token: fellow.token });
    assert.equal(people.status, 200, JSON.stringify(people.body));
    assertNoLeak('people search', people.body);
    const messages = await h.api.request('GET', `/messages/search?q=${encodeURIComponent('hidden profile')}`, { token: fellow.token });
    assert.equal(messages.status, 200);
    assert.ok(!messages.body.items.some((r: { conversationId: string }) => r.conversationId === conversationId), 'trip chats are not in message search');
    assertNoLeak('message search', messages.body);
  });

  test('the hidden member is still named to the organiser and staff in the trip group page data (web uses these routes)', async () => {
    for (const token of [organiser, admin]) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token });
      assert.equal(view.body.viewerIsOrganizer || view.body.viewerIsAdmin, true);
      assert.ok(JSON.stringify(view.body).includes(hidden.id));
    }
    const own = await h.api.request('GET', `/conversations/${conversationId}`, { token: hidden.token });
    assert.ok(own.body.members.some((m: { id: string }) => m.id === hidden.id), 'the hidden member sees themself');
  });
});
