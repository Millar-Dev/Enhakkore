import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime, broadcastMessage, MAX_SOCKETS_PER_USER } from '../src/realtime/socket';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Removed members lose the live chat channel (M-2 follow-up):
 * - conversation:join re-checks the place behind the chat for every subject type,
 * - leaving a gathering's guest list and a control-centre booking cancellation take the socket off the room,
 * - typing acks, the per-member connection cap,
 * - actor-role checks only count ACTIVE memberships, and a control-centre DECLINE clears roles and sub-groups.
 */
let api: Api;
let admin = '';
let server: http.Server;
let base = '';
const stamp = Date.now().toString(36).slice(-6);
const sockets: Socket[] = [];
let n = 0;
const req = (method: string, path: string, token?: string, body?: unknown) => api.request(method, path, { token, body });

function open(token: string) {
  const s = connect(base, { path: '/realtime', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const events: { name: string; payload: any }[] = [];
  s.onAny((name: string, payload: unknown) => events.push({ name, payload }));
  const ready = new Promise<string>((resolve) => {
    const t = setTimeout(() => resolve('timeout'), 5000);
    s.once('connect', () => { clearTimeout(t); resolve('connected'); });
    s.once('connect_error', (e) => { clearTimeout(t); resolve(`error:${e.message}`); });
  });
  return { s, events, ready };
}
function ackOf(s: Socket, event: string, payload: unknown) {
  return new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ack for ${event}`)), 3000);
    s.emit(event, payload, (r: { ok: boolean; error?: string }) => { clearTimeout(t); resolve(r); });
  });
}
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const fakeMessage = (body: string): any => ({ id: `r48-${Math.random()}`, body, kind: 'TEXT', createdAt: new Date().toISOString(), author: null });
const heard = (events: { name: string; payload: any }[], conversationId: string, body: string) =>
  events.some((e) => e.name === 'message:new' && e.payload?.conversationId === conversationId && e.payload?.message?.body === body);

async function person(prefix: string) {
  const m = await api.register(prefix);
  const username = `${prefix}${stamp}${++n}`.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  await prisma.user.update({ where: { id: m.id }, data: { username } });
  return { ...m, username };
}
async function community(accessType = 'PRIVATE', extra: Record<string, unknown> = {}) {
  n += 1;
  return prisma.community.create({ data: { slug: `r48-c-${stamp}-${n}`, name: `R48 ${stamp} ${n}`, kind: 'COMMUNITY', status: 'PUBLISHED', accessType, chatEnabled: true, ...extra } });
}
async function chatFor(subjectType: string, subjectId: string, userId: string) {
  const subject = { subjectType, subjectId };
  const conv = (await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } })) ?? (await prisma.conversation.create({ data: { ...subject, title: 'r48', kind: 'GROUP' } }));
  await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: conv.id, userId } }, create: { conversationId: conv.id, userId }, update: { leftAt: null, bannedAt: null } });
  return conv;
}
const memberRow = (communityId: string, userId: string) => prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } });
const chatRow = (conversationId: string, userId: string) => prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });

before(async () => {
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  for (const s of sockets) s.close();
  await new Promise((r) => server.close(r));
  await api.close();
});

/* ---------------------- conversation:join re-checks the subject ---------------------- */

type Subject = { conversationId: string; revoke: () => Promise<void> };

/** Joins while the place is held, revokes the place behind the chat (chat row left untouched), then a fresh socket must be refused. */
async function joinThenRevoke(m: { token: string; id: string }, subject: Subject) {
  const first = open(m.token);
  assert.equal(await first.ready, 'connected');
  assert.deepEqual(await ackOf(first.s, 'conversation:join', subject.conversationId), { ok: true }, 'joins while the place is held');
  await subject.revoke();
  const row = await chatRow(subject.conversationId, m.id);
  assert.ok(row && !row.leftAt && !row.bannedAt, 'the chat row is still open (simulates a path that forgot it)');
  const fresh = open(m.token);
  assert.equal(await fresh.ready, 'connected');
  assert.deepEqual(await ackOf(fresh.s, 'conversation:join', subject.conversationId), { ok: false, error: 'not_member' });
  const body = `r48-after-revoke-${Math.random()}`;
  broadcastMessage(subject.conversationId, fakeMessage(body));
  await settle();
  assert.equal(heard(fresh.events, subject.conversationId, body), false, 'a refused socket hears nothing');
}

describe('conversation:join refuses people who lost the place behind the chat', () => {
  test('community: DECLINED (chat row kept)', async () => {
    const m = await person('r48jc');
    const c = await community('PRIVATE');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: m.id, status: 'ACTIVE' } });
    const conv = await chatFor('COMMUNITY', c.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: m.id } }, data: { status: 'DECLINED' } })) });
  });

  test('sub-group: LEFT (chat row kept)', async () => {
    const m = await person('r48jg');
    const parent = await community('FREE');
    const g = await prisma.community.create({ data: { slug: `r48-g-${stamp}-${++n}`, name: `R48 g ${stamp} ${n}`, kind: 'GROUP', parentId: parent.id, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: m.id, status: 'ACTIVE' }, { communityId: g.id, userId: m.id, status: 'ACTIVE' }] });
    const conv = await chatFor('COMMUNITY', g.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.communityMember.update({ where: { communityId_userId: { communityId: g.id, userId: m.id } }, data: { status: 'LEFT' } })) });
  });

  test('activity: participation withdrawn', async () => {
    const m = await person('r48ja');
    const host = await person('r48jah');
    const activity = await prisma.activity.create({ data: { slug: `r48-act-${stamp}-${++n}`, title: 'R48 activity', description: 'A walk.', organiserName: 'Host', organiserUserId: host.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 3 * 86_400_000) } });
    await prisma.activityParticipant.create({ data: { activityId: activity.id, userId: m.id, status: 'APPROVED' } });
    const conv = await chatFor('ACTIVITY', activity.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.activityParticipant.updateMany({ where: { activityId: activity.id, userId: m.id }, data: { status: 'WITHDRAWN' } })) });
  });

  test('event: registration cancelled', async () => {
    const m = await person('r48je');
    const host = await person('r48jeh');
    const event = await prisma.event.create({ data: { slug: `r48-evt-${stamp}-${++n}`, title: 'R48 event', description: 'A concert.', startsAt: new Date(Date.now() + 5 * 86_400_000), status: 'PUBLISHED', chatEnabled: true, managerId: host.id, registrationMode: 'ENHAKKORE' } });
    const reg = await prisma.eventRegistration.create({ data: { reference: `R48-${stamp}-${++n}`, eventId: event.id, userId: m.id, name: 'Test Person', phone: '+255712345678', status: 'CONFIRMED' } });
    const conv = await chatFor('EVENT', event.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.eventRegistration.update({ where: { id: reg.id }, data: { status: 'CANCELLED' } })) });
  });

  test('gathering: no longer on the guest list', async () => {
    const m = await person('r48jn');
    const host = await person('r48jnh');
    const g = await prisma.gathering.create({ data: { slug: `r48-gath-${stamp}-${++n}`, title: 'R48 gathering', description: 'Drinks.', hostId: host.id, startsAt: new Date(Date.now() + 2 * 86_400_000), shareCode: `R48${stamp}${n}`, chatEnabled: true } });
    await prisma.gatheringRsvp.create({ data: { gatheringId: g.id, userId: m.id, status: 'GOING' } });
    const conv = await chatFor('GATHERING', g.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.gatheringRsvp.update({ where: { gatheringId_userId: { gatheringId: g.id, userId: m.id } }, data: { status: 'NOT_GOING' } })) });
  });

  test('gaming session: no longer a player', async () => {
    const m = await person('r48js');
    const host = await person('r48jsh');
    const session = await prisma.gamingSession.create({ data: { slug: `r48-gs-${stamp}-${++n}`, organiserId: host.id, title: 'R48 session', game: 'FIFA', platform: 'PS5', startsAt: new Date(Date.now() + 86_400_000), capacity: 4 } });
    await prisma.gamingSessionPlayer.create({ data: { sessionId: session.id, userId: m.id } });
    const conv = await chatFor('GAMING_SESSION', session.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.gamingSessionPlayer.deleteMany({ where: { sessionId: session.id, userId: m.id } })) });
  });

  test('gaming group: membership no longer ACTIVE', async () => {
    const m = await person('r48jt');
    const host = await person('r48jth');
    const group = await prisma.gamingGroup.create({ data: { slug: `r48-gg-${stamp}-${++n}`, kind: 'TEAM', name: `R48 team ${n}`, ownerId: host.id } });
    await prisma.gamingGroupMember.create({ data: { groupId: group.id, userId: m.id, status: 'ACTIVE' } });
    const conv = await chatFor('GAMING_GROUP', group.id, m.id);
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.gamingGroupMember.update({ where: { groupId_userId: { groupId: group.id, userId: m.id } }, data: { status: 'LEFT' } })) });
  });

  test('trip group: booking no longer holds a seat (chat row kept); the organiser still joins', async () => {
    const organizerUser = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.organizer } });
    const conv = await prisma.conversation.findFirstOrThrow({ where: { tripDateId: { not: null }, archivedAt: null, departure: { endDate: { gt: new Date() }, trip: { organizer: { userId: organizerUser.id } } } }, include: { departure: true } });
    const m = await person('r48jtr');
    const booking = await prisma.booking.create({ data: { reference: `R48-${stamp}-${++n}`, tripId: conv.departure!.tripId, tripDateId: conv.tripDateId!, userId: m.id, status: 'CONFIRMED', paymentStatus: 'PAID', tripAmount: 1000, totalAmount: 1000 } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id, role: 'TRAVELER' } });
    await joinThenRevoke(m, { conversationId: conv.id, revoke: async () => void (await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } })) });
    // The organiser's side is not affected.
    const organizer = open(await api.login(ACCOUNTS.organizer));
    assert.equal(await organizer.ready, 'connected');
    await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: conv.id, userId: organizerUser.id } }, create: { conversationId: conv.id, userId: organizerUser.id, role: 'ORGANIZER' }, update: {} });
    assert.deepEqual(await ackOf(organizer.s, 'conversation:join', conv.id), { ok: true });
  });

  test('private (DIRECT) chat: participants join, nobody else does', async () => {
    const a = await person('r48jda');
    const b = await person('r48jdb');
    const c = await person('r48jdc');
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'dm', directKey: [a.id, b.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const sa = open(a.token);
    const sc = open(c.token);
    assert.equal(await sa.ready, 'connected');
    assert.equal(await sc.ready, 'connected');
    assert.deepEqual(await ackOf(sa.s, 'conversation:join', conv.id), { ok: true });
    assert.deepEqual(await ackOf(sc.s, 'conversation:join', conv.id), { ok: false, error: 'not_member' });
  });
});

/* ------------------------------ removal paths ------------------------------ */

describe('removal paths take the socket off the room', () => {
  test('leaving a gathering\'s guest list (RSVP no longer GOING) marks the chat left and stops live messages', async () => {
    const host = await person('r48gh');
    const m = await person('r48gm');
    const g = await prisma.gathering.create({ data: { slug: `r48-gl-${stamp}-${++n}`, title: 'R48 leave', description: 'Drinks.', hostId: host.id, startsAt: new Date(Date.now() + 2 * 86_400_000), shareCode: `R48L${stamp}${n}`, chatEnabled: true } });
    const going = await req('POST', `/community/xp/gatherings/${g.slug}/rsvp`, m.token, { status: 'GOING' });
    assert.equal(going.status, 200, JSON.stringify(going.body));
    assert.equal(going.body.status, 'GOING');
    const conv = await chatFor('GATHERING', g.id, m.id);
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    const leave = await req('POST', `/community/xp/gatherings/${g.slug}/rsvp`, m.token, { status: 'NOT_GOING' });
    assert.equal(leave.status, 200, JSON.stringify(leave.body));
    assert.ok((await chatRow(conv.id, m.id))?.leftAt, 'chat marked left');
    await settle();
    const body = `r48-gathering-after-leave-${stamp}`;
    broadcastMessage(conv.id, fakeMessage(body));
    await settle();
    assert.equal(heard(live.events, conv.id, body), false, 'former guest still hears the chat live');
  });

  test('control-centre cancellation of a confirmed application stops the traveller hearing the trip chat', async () => {
    const organizerUser = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.organizer } });
    const conv = await prisma.conversation.findFirstOrThrow({ where: { tripDateId: { not: null }, archivedAt: null, departure: { endDate: { gt: new Date() }, trip: { organizer: { userId: organizerUser.id } } } }, include: { departure: true } });
    const m = await person('r48cc');
    const booking = await prisma.booking.create({ data: { reference: `R48C-${stamp}-${++n}`, channel: 'APPLICATION', tripId: conv.departure!.tripId, tripDateId: conv.tripDateId!, userId: m.id, status: 'CONFIRMED', paymentStatus: 'PAID', tripAmount: 1000, totalAmount: 1000 } });
    await prisma.conversationMember.create({ data: { conversationId: conv.id, userId: m.id, role: 'TRAVELER' } });
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', conv.id), { ok: true });
    const r = await req('POST', `/cc/applications/${booking.id}/decision`, admin, { action: 'cancel', reason: 'r48 retest' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await chatRow(conv.id, m.id), null);
    const body = `r48-cc-cancel-${stamp}`;
    broadcastMessage(conv.id, fakeMessage(body));
    await settle();
    assert.equal(heard(live.events, conv.id, body), false);
  });
});

/* ------------------------------ typing ack and cap ------------------------------ */

describe('typing ack and connection cap', () => {
  test('conversation:typing acks: ok in the room, not_joined outside it, silenced when muted, not_member when removed', async () => {
    const a = await person('r48ta');
    const b = await person('r48tb');
    const conv = await prisma.conversation.create({ data: { title: `R48 typing ${stamp}`, kind: 'GROUP', members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const sa = open(a.token);
    const sb = open(b.token);
    assert.equal(await sa.ready, 'connected');
    assert.equal(await sb.ready, 'connected');
    assert.deepEqual(await ackOf(sa.s, 'conversation:typing', conv.id), { ok: false, error: 'not_joined' });
    assert.deepEqual(await ackOf(sa.s, 'conversation:join', conv.id), { ok: true });
    assert.deepEqual(await ackOf(sb.s, 'conversation:join', conv.id), { ok: true });
    assert.deepEqual(await ackOf(sa.s, 'conversation:typing', conv.id), { ok: true });
    await settle(150);
    assert.ok(sb.events.some((e) => e.name === 'conversation:typing' && e.payload?.userId === a.id), 'the other member sees it');
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: conv.id, userId: a.id } }, data: { silencedUntil: new Date(Date.now() + 60_000) } });
    assert.deepEqual(await ackOf(sa.s, 'conversation:typing', conv.id), { ok: false, error: 'silenced' });
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: conv.id, userId: a.id } }, data: { silencedUntil: null, leftAt: new Date() } });
    assert.deepEqual(await ackOf(sa.s, 'conversation:typing', conv.id), { ok: false, error: 'not_member' });
    // Without an ack callback it still works (no throw, no reply).
    sb.s.emit('conversation:typing', conv.id);
  });

  test(`one member holds at most ${MAX_SOCKETS_PER_USER} connections; a closed one frees a slot; others are unaffected`, async () => {
    const m = await person('r48cap');
    const opened = Array.from({ length: MAX_SOCKETS_PER_USER }, () => open(m.token));
    assert.deepEqual(await Promise.all(opened.map((o) => o.ready)), opened.map(() => 'connected'));
    const extra = open(m.token);
    assert.equal(await extra.ready, 'error:too_many_connections');
    const other = await person('r48cap2');
    assert.equal(await open(other.token).ready, 'connected', 'another member is not affected');
    opened[0]!.s.close();
    await settle(200);
    assert.equal(await open(m.token).ready, 'connected', 'a slot frees up when a connection closes');
    for (const o of opened) o.s.close();
  });
});

/* ------------------------------ ACTIVE actor checks ------------------------------ */

describe('actor roles only count while the membership is ACTIVE', () => {
  for (const status of ['REMOVED', 'LEFT', 'PENDING', 'DECLINED']) {
    test(`a parent ADMIN whose row is ${status} (role kept) cannot manage sub-groups`, async () => {
      const parent = await community('PRIVATE');
      const g = await prisma.community.create({ data: { slug: `r48-sg-${stamp}-${++n}`, name: `R48 sg ${n}`, kind: 'GROUP', parentId: parent.id, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
      const ex = await person('r48ex');
      const victim = await person('r48vi');
      await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: ex.id, status, role: 'ADMIN' }, { communityId: parent.id, userId: victim.id, status: 'ACTIVE' }, { communityId: g.id, userId: victim.id, status: 'ACTIVE' }] });
      for (const role of ['REMOVE', 'MODERATOR', 'ADMIN']) {
        const r = await req('POST', `/community/xp/communities/${g.slug}/roles`, ex.token, { userId: victim.id, role });
        assert.equal(r.status, 403, `${role}: ${r.status} ${JSON.stringify(r.body)}`);
      }
      assert.equal((await memberRow(g.id, victim.id))?.status, 'ACTIVE');
      assert.equal((await memberRow(g.id, victim.id))?.role, 'MEMBER');
    });
  }

  test('an ACTIVE parent ADMIN still manages sub-groups (control)', async () => {
    const parent = await community('PRIVATE');
    const g = await prisma.community.create({ data: { slug: `r48-sgc-${stamp}-${++n}`, name: `R48 sgc ${n}`, kind: 'GROUP', parentId: parent.id, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
    const pa = await person('r48pa');
    const victim = await person('r48vc');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: pa.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: parent.id, userId: victim.id, status: 'ACTIVE' }, { communityId: g.id, userId: victim.id, status: 'ACTIVE' }] });
    const r = await req('POST', `/community/xp/communities/${g.slug}/roles`, pa.token, { userId: victim.id, role: 'MODERATOR' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rm = await req('POST', `/community/xp/communities/${g.slug}/roles`, pa.token, { userId: victim.id, role: 'REMOVE' });
    assert.equal(rm.status, 200, JSON.stringify(rm.body));
    assert.equal((await memberRow(g.id, victim.id))?.status, 'REMOVED');
  });

  test('control-centre DECLINE of an ACTIVE admin clears the role, marks chats left and ends sub-group memberships', async () => {
    const parent = await community('PRIVATE');
    const g = await prisma.community.create({ data: { slug: `r48-sgd-${stamp}-${++n}`, name: `R48 sgd ${n}`, kind: 'GROUP', parentId: parent.id, status: 'PUBLISHED', accessType: 'FREE', chatEnabled: true } });
    const m = await person('r48dec');
    await prisma.communityMember.createMany({ data: [{ communityId: parent.id, userId: m.id, status: 'ACTIVE', role: 'ADMIN' }, { communityId: g.id, userId: m.id, status: 'ACTIVE', role: 'MODERATOR' }] });
    const parentChat = await chatFor('COMMUNITY', parent.id, m.id);
    const groupChat = await chatFor('COMMUNITY', g.id, m.id);
    const live = open(m.token);
    assert.equal(await live.ready, 'connected');
    assert.deepEqual(await ackOf(live.s, 'conversation:join', groupChat.id), { ok: true });
    const r = await req('POST', `/cc/communities/${parent.id}/members/${m.id}/role`, admin, { role: 'DECLINE' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await memberRow(parent.id, m.id);
    assert.equal(row?.status, 'DECLINED');
    assert.equal(row?.role, 'MEMBER', 'elevated role cleared');
    const sub = await memberRow(g.id, m.id);
    assert.equal(sub?.status, 'LEFT');
    assert.equal(sub?.role, 'MEMBER');
    assert.ok((await chatRow(parentChat.id, m.id))?.leftAt, 'parent chat marked left');
    assert.ok((await chatRow(groupChat.id, m.id))?.leftAt, 'sub-group chat marked left');
    const body = `r48-after-decline-sub-${stamp}`;
    broadcastMessage(groupChat.id, fakeMessage(body));
    await settle();
    assert.equal(heard(live.events, groupChat.id, body), false, 'the live socket left the sub-group room');
    // Declined people still cannot let themselves back in.
    assert.equal((await req('POST', `/community/xp/communities/${parent.slug}/join`, m.token, {})).status, 403);
  });

  test('control-centre DECLINE of a PENDING request still works; the owner account cannot be declined', async () => {
    const c = await community('APPROVAL');
    const p = await person('r48pen');
    const owner = await person('r48own');
    await prisma.communityMember.createMany({ data: [{ communityId: c.id, userId: p.id, status: 'PENDING' }, { communityId: c.id, userId: owner.id, status: 'ACTIVE', role: 'OWNER' }] });
    assert.equal((await req('POST', `/cc/communities/${c.id}/members/${p.id}/role`, admin, { role: 'DECLINE' })).status, 200);
    assert.equal((await memberRow(c.id, p.id))?.status, 'DECLINED');
    assert.equal((await req('POST', `/cc/communities/${c.id}/members/${owner.id}/role`, admin, { role: 'DECLINE' })).status, 403);
    assert.equal((await memberRow(c.id, owner.id))?.status, 'ACTIVE');
    // APPROVE is unchanged.
    assert.equal((await req('POST', `/cc/communities/${c.id}/members/${p.id}/role`, admin, { role: 'APPROVE' })).status, 200);
    assert.equal((await memberRow(c.id, p.id))?.status, 'ACTIVE');
  });
});
