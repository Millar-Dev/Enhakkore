import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { env } from '../src/env';
import { setImageClassifier } from '../src/services/safety';
import { ACCOUNTS, prisma } from './helpers';
import { pushTestOutbox } from '../src/services/push';
import { eventually, harness, settle, type Harness, type Member } from './p1-child-helpers';

/**
 * P1 / A2-1 (and A2-10): trip group chats (routes/conversations.ts) follow the same child-safety rules
 * as other mixed-age chats.
 *  - Names: the organiser and Enhakkore's team see everyone; a traveller sees by name only their own age
 *    category plus the organiser; anyone else is "Member" with no id, username, avatar or country.
 *    Members list, messages, pinned, documents, the inbox row and live socket copies.
 *  - Country respects the member's location-privacy setting.
 *  - Notifications carry no author name (row and push).
 *  - Posting: own-storage attachments only (no javascript:, no outside hosts), the sexual-content filter
 *    with three strikes, and no outside links for travellers (the organiser and team may link).
 *  - A seat that was left or banned is not a member (REST and live channel).
 */
let h: Harness;
let organiser = '';
let admin = '';
let michael = '';
let michaelId = '';
let organiserId = '';
let conversationId = '';
let tripId = '';
let departureId = '';
let kid: Member;
let kid2: Member;
let adult: Member;
let ownHost = '';

async function seat(m: Member, extra: { leftAt?: Date; bannedAt?: Date } = {}) {
  await prisma.conversationMember.create({ data: { conversationId, userId: m.id, role: 'TRAVELER', ...extra } });
  await prisma.booking.create({ data: { reference: `P1C-${m.id.slice(-8)}`.toUpperCase(), tripId, tripDateId: departureId, userId: m.id, status: 'CONFIRMED', paymentStatus: 'APPROVED', tripAmount: 1000, totalAmount: 1000 } });
}

async function post(token: string, body: Record<string, unknown>) {
  return h.api.request('POST', `/conversations/${conversationId}/messages`, { token, body });
}

before(async () => {
  h = await harness('tc');
  organiser = await h.api.login(ACCOUNTS.organizer);
  admin = await h.api.login(ACCOUNTS.admin);
  michael = await h.api.login(ACCOUNTS.michael);
  michaelId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.michael } })).id;
  organiserId = (await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.organizer } })).id;
  // Michael's current Mikumi departure (confirmed booking): made current so the group takes posts.
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { members: { some: { userId: michaelId } }, departure: { trip: { organizer: { userId: organiserId } }, bookings: { some: { userId: michaelId, status: 'CONFIRMED' } } } } });
  const booking = await prisma.booking.findFirstOrThrow({ where: { userId: michaelId, status: 'CONFIRMED', tripDateId: conversation.tripDateId! } });
  conversationId = conversation.id;
  tripId = booking.tripId;
  departureId = booking.tripDateId;
  await prisma.conversation.update({ where: { id: conversationId }, data: { archivedAt: null } });
  await prisma.tripDate.update({ where: { id: departureId }, data: { endDate: new Date(Date.now() + 10 * 86_400_000) } });
  kid = await h.member('tripkid', 14, { country: 'Kenya' });
  kid2 = await h.member('tripkidb', 13);
  adult = await h.member('tripadult', 30);
  for (const m of [kid, kid2, adult]) await seat(m);
  ownHost = new URL(h.api.base).host;
});
after(async () => {
  setImageClassifier(null);
  fs.rmSync(path.join(env.storage.localDir, 'public', photoFolder), { recursive: true, force: true });
  await h.close();
});

const photoFolder = `p1-trip-photo-${crypto.randomUUID()}`;
/** A real photo written into public storage, as a stored upload, at its address on this API. */
async function storedPhoto() {
  const rel = `${photoFolder}/${crypto.randomUUID()}.jpg`;
  const onDisk = path.join(env.storage.localDir, 'public', rel);
  fs.mkdirSync(path.dirname(onDisk), { recursive: true });
  fs.writeFileSync(onDisk, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3a7' } }).jpeg().toBuffer());
  return `http://${ownHost}/uploads/${rel}`;
}

describe('A2-1 names follow the age rule', () => {
  test('REGRESSION (sec-final VULN trip group): an adult traveller sees an under-16 only as "Member" in the members list, messages, pinned items, documents and the inbox row', async () => {
    const hello = await post(kid.token, { body: 'hello from the back seat' });
    assert.equal(hello.status, 201, JSON.stringify(hello.body));
    const doc = await post(kid.token, { kind: 'DOCUMENT', body: 'packing list', attachments: [`http://${ownHost}/api/uploads/p1-packing.pdf`] });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    assert.equal((await h.api.request('POST', `/conversations/${conversationId}/messages/${hello.body.id}/pin`, { token: organiser })).status, 200);

    for (const viewer of [michael, adult.token]) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token: viewer });
      assert.equal(view.status, 200, JSON.stringify(view.body));
      const text = JSON.stringify(view.body);
      for (const secret of [kid.id, kid.name, kid.username, 'Kenya', `${kid.username}.jpg`]) assert.ok(!text.includes(secret), `GET /:id leaks ${secret}`);
      const anonymous = view.body.members.filter((m: { anonymous?: boolean }) => m.anonymous);
      assert.ok(anonymous.length >= 2, 'the under-16s are listed as anonymous members');
      for (const m of anonymous) {
        assert.equal(m.name, 'Member');
        assert.equal(m.avatarUrl, null);
        assert.equal(m.country, null);
        assert.ok(!m.id || m.id.startsWith('hidden-'), `anonymous member id ${m.id}`);
      }
      const pinned = view.body.pinned.find((m: { id: string }) => m.id === hello.body.id);
      assert.equal(pinned.author.name, 'Member');
      assert.equal(pinned.author.id, '');
      const document = view.body.documents.find((m: { id: string }) => m.id === doc.body.id);
      assert.equal(document.author.id, '');

      const list = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: viewer });
      const seen = list.body.items.find((m: { id: string }) => m.id === hello.body.id);
      assert.deepEqual({ id: seen.author.id, name: seen.author.name, avatarUrl: seen.author.avatarUrl }, { id: '', name: 'Member', avatarUrl: null });
      assert.ok(!JSON.stringify(list.body).includes(kid.id));
    }
    const inbox = await h.api.request('GET', '/conversations', { token: adult.token });
    const row = inbox.body.items.find((c: { id: string }) => c.id === conversationId);
    assert.ok(row.lastMessage, 'inbox row has a last message');
    assert.ok(!JSON.stringify(row).includes(kid.id) && !JSON.stringify(row).includes(kid.name), 'inbox row does not name the under-16');
  });

  test('the organiser and Enhakkore\'s team still see every traveller by name and id', async () => {
    for (const viewer of [organiser, admin]) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token: viewer });
      assert.equal(view.status, 200, JSON.stringify(view.body));
      const listed = view.body.members.find((m: { id: string }) => m.id === kid.id);
      assert.ok(listed, 'the under-16 is listed by id');
      assert.equal(listed.name, kid.name);
      const list = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: viewer });
      assert.ok(list.body.items.some((m: { author: { id: string; name: string } }) => m.author.id === kid.id && m.author.name === kid.name));
    }
  });

  test('an under-16 sees the other under-16s and the organiser by name, and adults as "Member"', async () => {
    const posted = await post(adult.token, { body: 'adult traveller here' });
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    const fromOrganiser = await post(organiser, { kind: 'ANNOUNCEMENT', body: 'Bus leaves at 7.' });
    assert.equal(fromOrganiser.status, 201, JSON.stringify(fromOrganiser.body));
    const view = await h.api.request('GET', `/conversations/${conversationId}`, { token: kid2.token });
    assert.equal(view.status, 200);
    assert.equal(view.body.members.find((m: { id: string }) => m.id === kid.id)?.name, kid.name, 'same category by name');
    assert.ok(view.body.members.some((m: { id: string }) => m.id === organiserId), 'organiser by name');
    assert.ok(!JSON.stringify(view.body).includes(adult.id), 'the adult traveller is not named to an under-16');
    const list = await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: kid2.token });
    assert.equal(list.body.items.find((m: { id: string }) => m.id === posted.body.id).author.id, '');
    const announcement = list.body.items.find((m: { id: string }) => m.id === fromOrganiser.body.id);
    assert.equal(announcement.author.id, organiserId);
    assert.equal(announcement.author.isOrganizer, true);
  });

  test('country follows the member\'s location-privacy setting, for travellers and the organiser alike', async () => {
    const quiet = await h.member('tripquiet', 32, { country: 'Uganda' });
    await prisma.user.update({ where: { id: quiet.id }, data: { profileFields: JSON.stringify({ location: 'PRIVATE' }) } });
    await seat(quiet);
    for (const viewer of [michael, organiser]) {
      const view = await h.api.request('GET', `/conversations/${conversationId}`, { token: viewer });
      const listed = view.body.members.find((m: { id: string }) => m.id === quiet.id);
      assert.ok(listed, 'listed by name');
      assert.equal(listed.country, null, 'country hidden');
    }
    const own = await h.api.request('GET', `/conversations/${conversationId}`, { token: quiet.token });
    assert.equal(own.body.members.find((m: { id: string }) => m.id === quiet.id).country, 'Uganda', 'a member sees their own country');
    const shown = (await h.api.request('GET', `/conversations/${conversationId}`, { token: michael })).body.members.find((m: { id: string }) => m.id === adult.id);
    assert.equal(shown.country, 'Tanzania', 'the default setting still shows the country to members');
  });
});

describe('A2-1 live copies', () => {
  test('socket copies: the adult gets "Member" for an under-16 author, the organiser and the other under-16 get the name; an organiser post is named to everyone', async () => {
    const adultSocket = await h.open(michael);
    const organiserSocket = await h.open(organiser);
    const kidSocket = await h.open(kid2.token);
    for (const s of [adultSocket, organiserSocket, kidSocket]) assert.deepEqual(await h.join(s.s, conversationId), { ok: true });
    const posted = await post(kid.token, { body: 'live hello' });
    assert.equal(posted.status, 201);
    const copy = (s: typeof adultSocket, id: string) => eventually(() => s.events.find((e) => e.name === 'message:new' && e.payload.message.id === id));
    assert.equal((await copy(adultSocket, posted.body.id))!.payload.message.author.id, '');
    assert.equal((await copy(adultSocket, posted.body.id))!.payload.message.author.name, 'Member');
    assert.equal((await copy(organiserSocket, posted.body.id))!.payload.message.author.id, kid.id);
    assert.equal((await copy(kidSocket, posted.body.id))!.payload.message.author.id, kid.id);

    const byAdult = await post(adult.token, { body: 'adult live' });
    assert.equal((await copy(kidSocket, byAdult.body.id))!.payload.message.author.id, '', 'an adult author is not named to an under-16 live');
    const byOrganiser = await post(organiser, { body: 'organiser live' });
    assert.equal((await copy(kidSocket, byOrganiser.body.id))!.payload.message.author.id, organiserId, 'the organiser is named to everyone');
    assert.equal((await copy(adultSocket, byOrganiser.body.id))!.payload.message.author.id, organiserId);
  });
});

describe('A2-1 notifications', () => {
  test('the chat notice and its push name nobody, for every recipient', async () => {
    const link = `/account/groups/${conversationId}`;
    await prisma.notification.deleteMany({ where: { link } });
    pushTestOutbox.length = 0;
    const posted = await post(kid.token, { body: 'see you all at the gate' });
    assert.equal(posted.status, 201);
    const rows = await eventually(async () => {
      const found = await prisma.notification.findMany({ where: { link, type: 'CHAT_MESSAGE' } });
      return found.some((n) => n.userId === michaelId) && found.some((n) => n.userId === organiserId) ? found : null;
    });
    assert.ok(rows, 'members were notified');
    for (const n of rows!) {
      assert.match(n.title, /^New messages · /);
      assert.ok(!n.title.includes(kid.name) && !n.body.includes('tripkid') && !n.body.includes(kid.username), `notification names the author: ${n.title} / ${n.body}`);
    }
    const pushes = await eventually(() => (pushTestOutbox.some((p) => p.userId === michaelId) ? pushTestOutbox : null));
    assert.ok(pushes, 'push sent');
    for (const p of pushes!.filter((x) => x.link === link)) {
      assert.ok(!JSON.stringify(p).includes('tripkid'), `push names the author: ${JSON.stringify(p)}`);
      assert.equal(p.icon ?? null, null, 'push carries no author picture');
    }
  });
});

describe('A2-1 posting safety', () => {
  test('REGRESSION (sec-final VULN trip group): javascript: and outside-host attachments are refused with 400; an own-storage attachment works', async () => {
    for (const url of ['javascript:alert(1)', 'https://tracker.example.net/uploads/pixel.gif', 'data:text/html,<script>alert(1)</script>', 'https://res.cloudinary.com.evil.example/uploads/x.jpg']) {
      const r = await post(kid.token, { kind: 'IMAGE', body: 'look', attachments: [url] });
      assert.equal(r.status, 400, `${url}: ${JSON.stringify(r.body)}`);
    }
    // A stored photo is delivered once the photo check has looked at it (and found it clean)...
    const photo = await storedPhoto();
    setImageClassifier(async () => false);
    const ok = await post(kid.token, { kind: 'IMAGE', body: 'our photo', attachments: [photo] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    // ...and is not delivered when it cannot be checked (photo checking not set up): the sender is asked to retry.
    setImageClassifier(null);
    const savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const unchecked = await post(kid.token, { kind: 'IMAGE', body: 'unchecked photo', attachments: [await storedPhoto()] });
      assert.equal(unchecked.status, 422, JSON.stringify(unchecked.body));
      assert.equal(unchecked.body.error?.code, 'photo_unchecked');
      assert.equal(await prisma.message.count({ where: { conversationId, body: 'unchecked photo' } }), 0, 'never stored');
    } finally {
      if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey;
    }
    const stored = await prisma.message.count({ where: { conversationId, attachments: { contains: 'javascript:' } } });
    assert.equal(stored, 0);
  });

  test('sexual text is removed with a warning, the chat notice names nobody, and three strikes remove the sender', async () => {
    const offender = await h.member('tripstrike', 15);
    await seat(offender);
    for (let i = 1; i <= 3; i++) {
      const r = await post(offender.token, { body: `send nudes ${i}` });
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.equal(r.body.error?.code, 'sexual_content');
    }
    assert.equal(await prisma.message.count({ where: { conversationId, body: { contains: 'send nudes' } } }), 0, 'never stored');
    assert.equal(await prisma.moderationStrike.count({ where: { userId: offender.id, conversationId } }), 3);
    const notices = await prisma.message.findMany({ where: { conversationId, kind: 'SYSTEM', moderationReason: { not: null } } });
    assert.ok(notices.length >= 3);
    for (const n of notices) assert.ok(!n.body.includes(offender.username) && !n.body.includes('tripstrike'), n.body);
    const row = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId, userId: offender.id } } });
    assert.ok(row.bannedAt && row.leftAt, 'removed after three strikes');
    assert.equal((await h.api.request('GET', `/conversations/${conversationId}`, { token: offender.token })).status, 404);
    assert.equal((await post(offender.token, { body: 'back again' })).status, 404);
    // The adult viewer sees the notices without the offender's id.
    const list = await h.api.request('GET', `/conversations/${conversationId}/messages?limit=80`, { token: michael });
    assert.ok(!JSON.stringify(list.body).includes(offender.id));
  });

  test('outside links: refused for a traveller (422), allowed for the organiser and the team; Enhakkore links are fine for everyone', async () => {
    const r = await post(adult.token, { body: 'cheaper here: https://example.com/deal' });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.error?.code, 'link_blocked');
    assert.equal((await post(kid.token, { body: 'add me on sketchy.xyz' })).status, 422);
    assert.equal((await post(adult.token, { body: 'details at https://theenhakkore.com/travel/mikumi' })).status, 201);
    assert.equal((await post(organiser, { body: 'Park rules: https://www.tanzaniaparks.go.tz/rules' })).status, 201);
  });
});

describe('A2-1 / A2-10 access', () => {
  test('a left or banned seat cannot read, post or join live; a stranger gets 404', async () => {
    const left = await h.member('tripleft', 30);
    const banned = await h.member('tripban', 30);
    await seat(left, { leftAt: new Date() });
    await seat(banned, { bannedAt: new Date() });
    const stranger = await h.member('tripstranger', 30);
    for (const m of [left, banned, stranger]) {
      assert.equal((await h.api.request('GET', `/conversations/${conversationId}`, { token: m.token })).status, 404, m.username);
      assert.equal((await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: m.token })).status, 404, m.username);
      assert.equal((await post(m.token, { body: 'hi' })).status, 404, m.username);
      const s = await h.open(m.token);
      assert.equal((await h.join(s.s, conversationId)).ok, false, `${m.username} joined live`);
    }
    const inbox = await h.api.request('GET', '/conversations', { token: banned.token });
    assert.ok(!inbox.body.items.some((c: { id: string }) => c.id === conversationId), 'a banned seat is not in the trip-group list');
  });

  test('legitimate use keeps working: travellers post, the organiser pins and announces, the itinerary shows, archived groups are read-only', async () => {
    const mine = await post(michael, { body: 'Looking forward to it' });
    assert.equal(mine.status, 201);
    assert.equal(mine.body.author.id, michaelId, 'own message keeps the author');
    const view = await h.api.request('GET', `/conversations/${conversationId}`, { token: michael });
    assert.equal(view.body.canPost, true);
    assert.ok(Array.isArray(view.body.trip.itinerary));
    assert.equal((await h.api.request('POST', `/conversations/${conversationId}/archive`, { token: organiser, body: { archive: true } })).status, 200);
    assert.equal((await post(michael, { body: 'after archive' })).status, 403);
    assert.equal((await h.api.request('GET', `/conversations/${conversationId}/messages`, { token: michael })).status, 200);
    assert.equal((await h.api.request('POST', `/conversations/${conversationId}/archive`, { token: organiser, body: { archive: false } })).status, 200);
    await settle(100);
  });
});
