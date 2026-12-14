import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { saveJoin } from '../src/services/communityMembership';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Regression tests for the round-2 realtime/community fixes:
 * 1. losing a place (tournament withdraw / disqualify, last session cancelled) takes the person off the live chat,
 *    while people who keep access another way stay on it;
 * 2. a suspension from a message report closes live connections, and cannot be used on out-ranking staff;
 * 3. a chat moderator cannot lift a removal the organiser made (but can lift a moderator's);
 * 4. DM reactions are refused once either side blocked the other;
 * 5. saveJoin never re-activates a removed/declined row unless an admin override is asked for;
 * 6. a muted community member sends no typing signal.
 */
let api: Api;
let server: http.Server;
let base = '';
let admin = '';
let counter = 0;
const stamp = Date.now().toString(36).slice(-5);
const sockets: Socket[] = [];

interface M { token: string; id: string; email: string; username: string }

async function member(prefix: string): Promise<M> {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { token: result.body.token as string, id: result.body.user.id as string, email, username };
}

async function staff(prefix: string, permissions: string[]): Promise<M> {
  const m = await member(prefix);
  const role = await prisma.adminRole.create({ data: { name: `r50-${prefix}-${stamp}-${counter}`, permissions: JSON.stringify(permissions) } });
  await prisma.user.update({ where: { id: m.id }, data: { role: 'STAFF', adminRoleId: role.id } });
  return m;
}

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

function ackOf(s: Socket, event: string, payload: unknown, ms = 3000) {
  return new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ack for ${event}`)), ms);
    s.emit(event, payload, (r: { ok: boolean; error?: string }) => { clearTimeout(t); resolve(r); });
  });
}
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const heard = (events: { name: string; payload: any }[], body: string) => events.some((e) => e.name === 'message:new' && e.payload?.message?.body === body);

async function openChat(token: string, subjectType: string, subjectId: string) {
  const r = await api.request('POST', '/experience-chats/open', { token, body: { subjectType, subjectId } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id as string;
}

async function live(token: string, conversationId: string) {
  const c = open(token);
  assert.equal(await c.ready, 'connected');
  assert.deepEqual(await ackOf(c.s, 'conversation:join', conversationId), { ok: true });
  return c;
}

async function post(token: string, conversationId: string, body: string) {
  const r = await api.request('POST', `/experience-chats/${conversationId}/messages`, { token, body: { body } });
  assert.ok(r.status === 201 || r.status === 200, JSON.stringify(r.body));
}

async function tournament(organiser: M, extra: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.tournament.create({ data: { slug: `r50t-${stamp}-${counter}`, title: `R50 Cup ${counter}`, status: 'REGISTRATION_OPEN', createdById: organiser.id, startsAt: new Date(Date.now() + 7 * 86400000), ...extra } });
}

async function entry(tournamentId: string, captain: M, extra: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.tournamentEntry.create({ data: { reference: `R50-${stamp}-${counter}`, tournamentId, captainId: captain.id, playerName: 'cap', gameUid: 'cap-uid', ...extra } });
}

async function activityWithChat(organiser: M, extra: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.activity.create({ data: { slug: `r50a-${stamp}-${counter}`, title: `R50 Activity ${counter}`, description: 'Activity for regression testing.', organiserName: 'Org', organiserUserId: organiser.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 86400000), ...extra } });
}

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

/* ------------------------- 1. Losing a place → off the live chat ------------------------- */

describe('1: losing a place takes the person off the live chat', () => {
  test('captain withdrawing the entry takes the whole team (captain and teammates) off the live chat', async () => {
    const organiser = await member('o1');
    const captain = await member('c1');
    const mate = await member('m1');
    const t = await tournament(organiser, { format: 'SQUAD', teamSize: 4 });
    const e = await entry(t.id, captain, { teamName: 'Team', inviteCode: `R50${stamp}${counter}`.toUpperCase().slice(0, 12) });
    await prisma.tournamentTeamMember.create({ data: { entryId: e.id, userId: mate.id, playerName: 'mate', gameUid: 'mate-uid' } });
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    await openChat(mate.token, 'TOURNAMENT', t.id);
    const m = await live(mate.token, chat);
    const w = await api.request('POST', `/community/tournaments/${t.slug}/withdraw`, { token: captain.token });
    assert.equal(w.status, 200);
    await post(organiser.token, chat, 'team-withdrawn-secret');
    await settle();
    assert.equal(heard(m.events, 'team-withdrawn-secret'), false, 'teammate of a withdrawn entry still hears the chat');
  });

  test('the organiser keeps the live chat when another team withdraws; withdrawing with no entry is 404', async () => {
    const organiser = await member('o2');
    const captain = await member('c2');
    const stranger = await member('s2');
    const t = await tournament(organiser);
    await entry(t.id, captain);
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    const org = await live(organiser.token, chat);
    assert.equal((await api.request('POST', `/community/tournaments/${t.slug}/withdraw`, { token: stranger.token })).status, 404);
    assert.equal((await api.request('POST', `/community/tournaments/${t.slug}/withdraw`, { token: captain.token })).status, 200);
    await post(organiser.token, chat, 'organiser-still-here');
    await settle();
    assert.ok(heard(org.events, 'organiser-still-here'), 'the organiser was wrongly taken off the live chat');
  });

  test('a registered player cannot disqualify an entry through the control centre; staff can, and the team goes off the live chat', async () => {
    const organiser = await member('o3');
    const captain = await member('c3');
    const t = await tournament(organiser);
    const e = await entry(t.id, captain);
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    await openChat(captain.token, 'TOURNAMENT', t.id);
    const c = await live(captain.token, chat);
    const forged = await api.request('PATCH', `/cc/entries/${e.id}`, { token: organiser.token, body: { status: 'DISQUALIFIED' } });
    assert.ok(forged.status === 403 || forged.status === 401, `member reached the control-centre route (${forged.status})`);
    await post(organiser.token, chat, 'still-registered');
    await settle();
    assert.ok(heard(c.events, 'still-registered'), 'control: a refused disqualification must not drop the player');
    assert.equal((await api.request('PATCH', `/cc/entries/${e.id}`, { token: admin, body: { status: 'DISQUALIFIED' } })).status, 200);
    await post(organiser.token, chat, 'after-disqualify');
    await settle();
    assert.equal(heard(c.events, 'after-disqualify'), false);
  });

  test('cancelling one session keeps the live chat while another registration still holds the place', async () => {
    const organiser = await member('o4');
    const reg = await member('r4');
    const activity = await activityWithChat(organiser, { scheduleType: 'RECURRING', startsAt: null });
    const s1 = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(Date.now() + 3 * 86400000) } });
    const s2 = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(Date.now() + 10 * 86400000) } });
    for (const s of [s1, s2]) await prisma.sessionRegistration.create({ data: { sessionId: s.id, userId: reg.id } });
    const chat = await openChat(organiser.token, 'ACTIVITY', activity.id);
    await openChat(reg.token, 'ACTIVITY', activity.id);
    const r = await live(reg.token, chat);
    assert.equal((await api.request('POST', `/community/sessions/${s1.id}/cancel`, { token: reg.token })).status, 200);
    await post(organiser.token, chat, 'one-left');
    await settle();
    assert.ok(heard(r.events, 'one-left'), 'still registered for another session, but dropped from the live chat');
    assert.equal((await api.request('POST', `/community/sessions/${s2.id}/cancel`, { token: reg.token })).status, 200);
    await post(organiser.token, chat, 'none-left');
    await settle();
    assert.equal(heard(r.events, 'none-left'), false, 'no registration left, yet still on the live chat');
  });

  test('cancelling someone else’s session id changes nothing for its registrant', async () => {
    const organiser = await member('o5');
    const reg = await member('r5');
    const attacker = await member('a5');
    const activity = await activityWithChat(organiser, { scheduleType: 'RECURRING', startsAt: null });
    const s1 = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(Date.now() + 3 * 86400000) } });
    await prisma.sessionRegistration.create({ data: { sessionId: s1.id, userId: reg.id } });
    const chat = await openChat(organiser.token, 'ACTIVITY', activity.id);
    await openChat(reg.token, 'ACTIVITY', activity.id);
    const r = await live(reg.token, chat);
    assert.equal((await api.request('POST', `/community/sessions/${s1.id}/cancel`, { token: attacker.token })).status, 200);
    await post(organiser.token, chat, 'unaffected');
    await settle();
    assert.ok(heard(r.events, 'unaffected'));
    assert.equal((await prisma.sessionRegistration.findFirst({ where: { sessionId: s1.id, userId: reg.id } }))?.status, 'REGISTERED');
  });
});

/* ------------------------- 2. Suspension from a message report ------------------------- */

describe('2: suspension from a message report', () => {
  async function report(reporter: M, target: M) {
    counter += 1;
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: `r50rep:${stamp}:${counter}`, requestStatus: 'ACCEPTED', requestedById: reporter.id, members: { create: [{ userId: reporter.id }, { userId: target.id }] } } });
    return prisma.report.create({ data: { reporterId: reporter.id, targetType: 'DIRECT_CONVERSATION', targetId: conv.id, reason: 'harassment' } });
  }

  test('closes every open connection of the suspended member', async () => {
    const reporter = await member('rp');
    const target = await member('tg');
    const a = open(target.token);
    const b = open(target.token);
    assert.equal(await a.ready, 'connected');
    assert.equal(await b.ready, 'connected');
    const rep = await report(reporter, target);
    const r = await api.request('POST', `/cc/messages/reports/${rep.id}/resolve`, { token: admin, body: { status: 'RESOLVED', resolution: 'Suspended', suspendUserId: target.id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await settle(600);
    assert.equal(a.s.connected, false);
    assert.equal(b.s.connected, false);
    const again = open(target.token);
    assert.notEqual(await again.ready, 'connected', 'a revoked session can reconnect');
  });

  test('a moderator cannot use it on a team member who out-ranks them, nor on themselves', async () => {
    const reporter = await member('rp');
    const mod = await staff('md', ['messages.view', 'messages.edit', 'members.edit']);
    const senior = await staff('sn', ['messages.view', 'messages.edit', 'members.edit', 'staff.edit', 'finance.edit']);
    const rep = await report(reporter, senior);
    const up = await api.request('POST', `/cc/messages/reports/${rep.id}/resolve`, { token: mod.token, body: { status: 'RESOLVED', resolution: 'Suspend my boss', suspendUserId: senior.id } });
    assert.equal(up.status, 403, JSON.stringify(up.body));
    assert.equal((await prisma.user.findUnique({ where: { id: senior.id } }))?.status, 'ACTIVE');
    const self = await api.request('POST', `/cc/messages/reports/${rep.id}/resolve`, { token: mod.token, body: { status: 'RESOLVED', resolution: 'Suspend myself', suspendUserId: mod.id } });
    assert.equal(self.status, 400, JSON.stringify(self.body));
    assert.equal((await prisma.user.findUnique({ where: { id: mod.id } }))?.status, 'ACTIVE');
    // Without members.edit, no suspension at all (existing rule).
    const viewer = await staff('vw', ['messages.view', 'messages.edit']);
    const plain = await member('pl');
    const no = await api.request('POST', `/cc/messages/reports/${rep.id}/resolve`, { token: viewer.token, body: { status: 'RESOLVED', resolution: 'Suspend', suspendUserId: plain.id } });
    assert.equal(no.status, 403);
    assert.equal((await prisma.user.findUnique({ where: { id: plain.id } }))?.status, 'ACTIVE');
  });
});

/* ------------------------- 3. Moderator restore ------------------------- */

describe('3: a moderator cannot undo the organiser’s removal', () => {
  async function setup() {
    const organiser = await member('lo');
    const modA = await member('la');
    const modB = await member('lb');
    const victim = await member('lv');
    const activity = await activityWithChat(organiser);
    for (const u of [modA, modB, victim]) await prisma.activityParticipant.create({ data: { activityId: activity.id, userId: u.id, status: 'APPROVED' } });
    const chat = await openChat(organiser.token, 'ACTIVITY', activity.id);
    for (const u of [modA, modB, victim]) await openChat(u.token, 'ACTIVITY', activity.id);
    for (const u of [modA, modB]) assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${u.id}/role`, { token: organiser.token, body: { role: 'MODERATOR' } })).status, 200);
    return { organiser, modA, modB, victim, chat };
  }
  const bannedAt = async (chat: string, userId: string) => (await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: chat, userId } } }))?.bannedAt ?? null;

  test('organiser removal: moderator restore is 403 and the ban stays; the organiser can restore', async () => {
    const { organiser, modA, victim, chat } = await setup();
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: organiser.token, body: {} })).status, 200);
    const r = await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modA.token, body: { restore: true } });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.ok(await bannedAt(chat, victim.id));
    // The removed member cannot restore themselves either.
    const selfRestore = await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: victim.token, body: { restore: true } });
    assert.notEqual(selfRestore.status, 200);
    assert.ok(await bannedAt(chat, victim.id));
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: organiser.token, body: { restore: true } })).status, 200);
    assert.equal(await bannedAt(chat, victim.id), null);
  });

  test('a removal by a moderator can still be lifted by that moderator or another moderator', async () => {
    const { modA, modB, victim, chat } = await setup();
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modA.token, body: {} })).status, 200);
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modB.token, body: { restore: true } })).status, 200);
    assert.equal(await bannedAt(chat, victim.id), null);
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modA.token, body: {} })).status, 200);
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modA.token, body: { restore: true } })).status, 200);
    assert.equal(await bannedAt(chat, victim.id), null);
  });

  test('a removal by staff, or with no recorded author, is not lifted by a moderator', async () => {
    const { modA, victim, chat } = await setup();
    const row = await prisma.conversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: chat, userId: victim.id } } });
    const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: ACCOUNTS.admin } });
    for (const bannedById of [adminUser.id, null]) {
      await prisma.conversationMember.update({ where: { id: row.id }, data: { bannedAt: new Date(), bannedById, leftAt: new Date() } });
      const r = await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: modA.token, body: { restore: true } });
      assert.equal(r.status, 403, `bannedById=${bannedById}: ${JSON.stringify(r.body)}`);
      assert.ok(await bannedAt(chat, victim.id));
    }
  });
});

/* ------------------------- 4. DM reactions and blocks ------------------------- */

describe('4: DM reactions respect blocks both ways', () => {
  async function dm() {
    const a = await member('da');
    const b = await member('db');
    counter += 1;
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: `r50dm:${stamp}:${counter}`, requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const fromA = await prisma.message.create({ data: { conversationId: conv.id, userId: a.id, body: 'from a' } });
    const fromB = await prisma.message.create({ data: { conversationId: conv.id, userId: b.id, body: 'from b' } });
    return { a, b, conv, fromA, fromB };
  }
  const react = (token: string, conv: string, msg: string) => api.request('POST', `/messages/${conv}/messages/${msg}/react`, { token, body: { emoji: '👍' } });

  test('control: reactions work without a block', async () => {
    const { a, b, conv, fromA, fromB } = await dm();
    assert.equal((await react(b.token, conv.id, fromA.id)).status, 200);
    assert.equal((await react(a.token, conv.id, fromB.id)).status, 200);
  });

  test('the blocker and the blocked person can neither react to the other nor to their own message', async () => {
    const { a, b, conv, fromA, fromB } = await dm();
    assert.equal((await api.request('POST', '/community/blocks', { token: a.token, body: { userId: b.id } })).status, 201);
    for (const [token, msg] of [[b.token, fromA.id], [a.token, fromB.id], [b.token, fromB.id], [a.token, fromA.id]] as const) {
      assert.equal((await react(token, conv.id, msg)).status, 403);
    }
    assert.equal(await prisma.messageReaction.count({ where: { messageId: { in: [fromA.id, fromB.id] } } }), 0);
    // Lifting the block restores reactions.
    assert.equal((await api.request('DELETE', `/community/blocks/${b.id}`, { token: a.token })).status, 200);
    assert.equal((await react(b.token, conv.id, fromA.id)).status, 200);
  });

  test('an outsider cannot react to a DM they are not in', async () => {
    const { conv, fromA } = await dm();
    const outsider = await member('dx');
    assert.equal((await react(outsider.token, conv.id, fromA.id)).status, 404);
  });
});

/* ------------------------- 5. saveJoin is conditional ------------------------- */

describe('5: saveJoin never re-activates a removed or declined member', () => {
  async function community(owner: M, accessType = 'FREE') {
    counter += 1;
    return prisma.community.create({ data: { slug: `r50c-${stamp}-${counter}`, name: `R50 ${counter}`, kind: 'COMMUNITY', accessType, status: 'PUBLISHED', chatEnabled: true, createdById: owner.id, members: { create: { userId: owner.id, role: 'OWNER', status: 'ACTIVE' } } } });
  }
  const statusOf = async (communityId: string, userId: string) => (await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } }))?.status ?? null;

  test('a REMOVED, BANNED or DECLINED row written after the checks is refused, not overwritten', async () => {
    const owner = await member('so');
    for (const status of ['REMOVED', 'BANNED', 'DECLINED']) {
      const x = await member('sx');
      const c = await community(owner);
      await prisma.communityMember.create({ data: { communityId: c.id, userId: x.id, status, message: status === 'REMOVED' ? 'REMOVED' : null } });
      await assert.rejects(saveJoin(c.id, x.id, 'ACTIVE'), (e: any) => e.status === 403);
      assert.equal(await statusOf(c.id, x.id), status);
    }
  });

  test('new and LEFT rows still join; an admin override still takes back a removed member', async () => {
    const owner = await member('so');
    const fresh = await member('sf');
    const leaver = await member('sl');
    const removed = await member('sr');
    const c = await community(owner);
    assert.equal((await saveJoin(c.id, fresh.id, 'ACTIVE')).status, 'ACTIVE');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: leaver.id, status: 'LEFT' } });
    assert.equal((await saveJoin(c.id, leaver.id, 'ACTIVE')).status, 'ACTIVE');
    await prisma.communityMember.create({ data: { communityId: c.id, userId: removed.id, status: 'REMOVED', message: 'REMOVED' } });
    // The removed member cannot let themselves back in through either join route.
    assert.equal((await api.request('POST', `/community/groups/${c.slug}/join`, { token: removed.token, body: {} })).status, 403);
    assert.equal((await api.request('POST', `/community/xp/communities/${c.slug}/join`, { token: removed.token })).status, 403);
    assert.equal(await statusOf(c.id, removed.id), 'REMOVED');
    // The owner adding them back is the explicit override.
    const add = await api.request('POST', `/community/xp/communities/${c.slug}/add`, { token: owner.token, body: { username: removed.username } });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(await statusOf(c.id, removed.id), 'ACTIVE');
  });

  test('parallel self-joins on a fresh row all succeed with one ACTIVE row', async () => {
    const owner = await member('so');
    const x = await member('sp');
    const c = await community(owner);
    const results = await Promise.all(Array.from({ length: 6 }, () => saveJoin(c.id, x.id, 'ACTIVE')));
    assert.ok(results.every((r) => r.status === 'ACTIVE'));
    assert.equal(await prisma.communityMember.count({ where: { communityId: c.id, userId: x.id } }), 1);
  });
});

/* ------------------------- 6. Typing and community mutes ------------------------- */

describe('6: a muted community member sends no typing signal', () => {
  test('muted → silenced ack and nobody hears it; unmuted → relayed', async () => {
    const owner = await member('to');
    const muted = await member('tm');
    counter += 1;
    const c = await prisma.community.create({ data: { slug: `r50ty-${stamp}-${counter}`, name: `R50 typing ${counter}`, kind: 'COMMUNITY', accessType: 'FREE', status: 'PUBLISHED', chatEnabled: true, createdById: owner.id, members: { create: [{ userId: owner.id, role: 'OWNER', status: 'ACTIVE' }, { userId: muted.id, status: 'ACTIVE' }] } } });
    const chat = await openChat(owner.token, 'COMMUNITY', c.id);
    await openChat(muted.token, 'COMMUNITY', c.id);
    const o = await live(owner.token, chat);
    const m = await live(muted.token, chat);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: muted.id } }, data: { mutedUntil: new Date(Date.now() + 3600_000) } });
    assert.deepEqual(await ackOf(m.s, 'conversation:typing', chat), { ok: false, error: 'silenced' });
    await settle(200);
    assert.equal(o.events.some((e) => e.name === 'conversation:typing' && e.payload?.userId === muted.id), false);
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: muted.id } }, data: { mutedUntil: new Date(Date.now() - 1000) } });
    assert.deepEqual(await ackOf(m.s, 'conversation:typing', chat), { ok: true });
    await settle(200);
    assert.ok(o.events.some((e) => e.name === 'conversation:typing' && e.payload?.userId === muted.id));
  });
});
