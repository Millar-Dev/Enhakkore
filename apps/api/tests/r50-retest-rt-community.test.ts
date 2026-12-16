import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime, MAX_SOCKETS_PER_USER } from '../src/realtime/socket';
import { ACCOUNTS, prisma, startApi, type Api } from './helpers';

/**
 * Independent round-2 retest (H-1, H-2, M-1, M-2, L-18). Each test states what a correct fix
 * should do; a failing assertion here is a finding.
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

async function rejoinRefused(token: string, chat: string) {
  const fresh = open(token);
  assert.equal(await fresh.ready, 'connected');
  const r = await ackOf(fresh.s, 'conversation:join', chat);
  fresh.s.close();
  return r.ok === false;
}

async function post(token: string, conversationId: string, body: string) {
  const r = await api.request('POST', `/experience-chats/${conversationId}/messages`, { token, body: { body } });
  assert.ok(r.status === 201 || r.status === 200, JSON.stringify(r.body));
}

async function community(accessType: string, owner: M, extra: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.community.create({
    data: { slug: `r2c-${stamp}-${counter}`, name: `R2 ${accessType} ${stamp} ${counter}`, kind: 'COMMUNITY', accessType, status: 'PUBLISHED', chatEnabled: true, createdById: owner.id, members: { create: { userId: owner.id, role: 'ADMIN', status: 'ACTIVE' } }, ...extra },
  });
}
const row = (communityId: string, userId: string) => prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } });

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

/* ------------------------------ M-2 removal paths ------------------------------ */

describe('M-2: removal paths not covered by the fix', () => {
  test('tournament: teammate withdraws -> stops hearing the tournament chat', async () => {
    const organiser = await member('tor');
    const captain = await member('tcap');
    const mate = await member('tmate');
    counter += 1;
    const t = await prisma.tournament.create({ data: { slug: `r2t-${stamp}-${counter}`, title: `R2 Cup ${counter}`, status: 'REGISTRATION_OPEN', format: 'SQUAD', teamSize: 4, createdById: organiser.id, startsAt: new Date(Date.now() + 7 * 86400000) } });
    const entry = await prisma.tournamentEntry.create({ data: { reference: `R2-${stamp}-${counter}`, tournamentId: t.id, captainId: captain.id, playerName: 'cap', gameUid: 'cap-uid', teamName: 'Team', inviteCode: `R2${stamp}${counter}`.toUpperCase().slice(0, 12) } });
    await prisma.tournamentTeamMember.create({ data: { entryId: entry.id, userId: mate.id, playerName: 'mate', gameUid: 'mate-uid' } });
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    await openChat(mate.token, 'TOURNAMENT', t.id);
    const m = await live(mate.token, chat);
    await post(organiser.token, chat, 'before-withdraw');
    await settle();
    assert.ok(heard(m.events, 'before-withdraw'), 'control: teammate hears the chat while registered');
    const w = await api.request('POST', `/community/tournaments/${t.slug}/withdraw`, { token: mate.token });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    await post(organiser.token, chat, 'after-withdraw-secret');
    await settle();
    assert.ok(await rejoinRefused(mate.token, chat), 'control: a fresh conversation:join is refused (re-check works)');
    assert.equal(heard(m.events, 'after-withdraw-secret'), false, 'BYPASS: withdrawn teammate still receives live tournament chat');
  });

  test('tournament: captain withdraws the entry -> captain stops hearing', async () => {
    const organiser = await member('tor');
    const captain = await member('tcap');
    counter += 1;
    const t = await prisma.tournament.create({ data: { slug: `r2t-${stamp}-${counter}`, title: `R2 Cup ${counter}`, status: 'REGISTRATION_OPEN', createdById: organiser.id, startsAt: new Date(Date.now() + 7 * 86400000) } });
    await prisma.tournamentEntry.create({ data: { reference: `R2-${stamp}-${counter}`, tournamentId: t.id, captainId: captain.id, playerName: 'cap', gameUid: 'cap-uid' } });
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    await openChat(captain.token, 'TOURNAMENT', t.id);
    const c = await live(captain.token, chat);
    const w = await api.request('POST', `/community/tournaments/${t.slug}/withdraw`, { token: captain.token });
    assert.equal(w.status, 200);
    await post(organiser.token, chat, 'captain-after-withdraw');
    await settle();
    assert.ok(await rejoinRefused(captain.token, chat), 'control: a fresh conversation:join is refused (re-check works)');
    assert.equal(heard(c.events, 'captain-after-withdraw'), false, 'BYPASS: withdrawn captain still receives live tournament chat');
  });

  test('tournament: staff DISQUALIFY an entry -> player stops hearing', async () => {
    const organiser = await member('tor');
    const captain = await member('tcap');
    counter += 1;
    const t = await prisma.tournament.create({ data: { slug: `r2t-${stamp}-${counter}`, title: `R2 Cup ${counter}`, status: 'REGISTRATION_OPEN', createdById: organiser.id, startsAt: new Date(Date.now() + 7 * 86400000) } });
    const entry = await prisma.tournamentEntry.create({ data: { reference: `R2-${stamp}-${counter}`, tournamentId: t.id, captainId: captain.id, playerName: 'cap', gameUid: 'cap-uid' } });
    const chat = await openChat(organiser.token, 'TOURNAMENT', t.id);
    await openChat(captain.token, 'TOURNAMENT', t.id);
    const c = await live(captain.token, chat);
    const d = await api.request('PATCH', `/cc/entries/${entry.id}`, { token: admin, body: { status: 'DISQUALIFIED' } });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    await post(organiser.token, chat, 'after-dq');
    await settle();
    assert.ok(await rejoinRefused(captain.token, chat), 'control: a fresh conversation:join is refused (re-check works)');
    assert.equal(heard(c.events, 'after-dq'), false, 'BYPASS: disqualified player still receives live tournament chat');
  });

  test('activity: cancelling the only session registration -> stops hearing the activity chat', async () => {
    const organiser = await member('aor');
    const reg = await member('areg');
    counter += 1;
    const activity = await prisma.activity.create({ data: { slug: `r2a-${stamp}-${counter}`, title: `R2 Run ${counter}`, description: 'Weekly run for testing.', organiserName: 'Org', organiserUserId: organiser.id, status: 'PUBLISHED', chatEnabled: true, scheduleType: 'RECURRING' } });
    const session = await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: new Date(Date.now() + 3 * 86400000) } });
    await prisma.sessionRegistration.create({ data: { sessionId: session.id, userId: reg.id } });
    const chat = await openChat(organiser.token, 'ACTIVITY', activity.id);
    await openChat(reg.token, 'ACTIVITY', activity.id);
    const r = await live(reg.token, chat);
    const c = await api.request('POST', `/community/sessions/${session.id}/cancel`, { token: reg.token });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    await post(organiser.token, chat, 'after-session-cancel');
    await settle();
    assert.ok(await rejoinRefused(reg.token, chat), 'control: a fresh conversation:join is refused (re-check works)');
    assert.equal(heard(r.events, 'after-session-cancel'), false, 'BYPASS: cancelled session registrant still receives live activity chat');
  });
});

/* ---------------------------------- L-18 ---------------------------------- */

describe('L-18 leftovers', () => {
  test('a chat MODERATOR cannot restore a member the ORGANISER removed', async () => {
    const organiser = await member('lor');
    const mod = await member('lmod');
    const victim = await member('lvic');
    counter += 1;
    const activity = await prisma.activity.create({ data: { slug: `r2l-${stamp}-${counter}`, title: `R2 L18 ${counter}`, description: 'Moderation test activity.', organiserName: 'Org', organiserUserId: organiser.id, status: 'PUBLISHED', chatEnabled: true, startsAt: new Date(Date.now() + 86400000) } });
    for (const u of [mod, victim]) await prisma.activityParticipant.create({ data: { activityId: activity.id, userId: u.id, status: 'APPROVED' } });
    const chat = await openChat(organiser.token, 'ACTIVITY', activity.id);
    await openChat(mod.token, 'ACTIVITY', activity.id);
    await openChat(victim.token, 'ACTIVITY', activity.id);
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${mod.id}/role`, { token: organiser.token, body: { role: 'MODERATOR' } })).status, 200);
    assert.equal((await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: organiser.token, body: {} })).status, 200);
    const restore = await api.request('POST', `/experience-chats/${chat}/members/${victim.id}/remove`, { token: mod.token, body: { restore: true } });
    const after = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: chat, userId: victim.id } } });
    assert.ok(after?.bannedAt, `BYPASS: moderator undid the organiser's removal (status ${restore.status}, body ${JSON.stringify(restore.body)})`);
  });

  test('DM reactions are refused once either side has blocked the other', async () => {
    const a = await member('dma');
    const b = await member('dmb');
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: [a.id, b.id].sort().join(':') + `:${stamp}`, requestStatus: 'ACCEPTED', requestedById: a.id, members: { create: [{ userId: a.id }, { userId: b.id }] } } });
    const msg = await prisma.message.create({ data: { conversationId: conv.id, userId: a.id, body: 'hello' } });
    assert.equal((await api.request('POST', '/community/blocks', { token: a.token, body: { userId: b.id } })).status, 201);
    const react = await api.request('POST', `/messages/${conv.id}/messages/${msg.id}/react`, { token: b.token, body: { emoji: '👍' } });
    assert.notEqual(react.status, 200, `blocked member reacted to the blocker's DM (status ${react.status})`);
  });
});

/* ---------------------------------- M-1 ---------------------------------- */

describe('M-1 leftovers', () => {
  test('suspension from a DM report resolution closes the live connection at once', async () => {
    const reporter = await member('rep');
    const target = await member('tgt');
    const c = open(target.token);
    assert.equal(await c.ready, 'connected');
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: `r2rep:${stamp}:${counter}`, requestStatus: 'ACCEPTED', requestedById: reporter.id, members: { create: [{ userId: reporter.id }, { userId: target.id }] } } });
    const report = await prisma.report.create({ data: { reporterId: reporter.id, targetType: 'DIRECT_CONVERSATION', targetId: conv.id, reason: 'harassment' } });
    const r = await api.request('POST', `/cc/messages/reports/${report.id}/resolve`, { token: admin, body: { status: 'RESOLVED', resolution: 'Suspended for harassment', suspendUserId: target.id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await prisma.user.findUnique({ where: { id: target.id } }))?.status, 'SUSPENDED');
    await settle(800);
    assert.equal(c.s.connected, false, 'GAP: suspended member keeps the open socket (until the 10-minute re-check)');
  });

  test(`connection cap (${MAX_SOCKETS_PER_USER}) holds against parallel handshakes`, async () => {
    const m = await member('cap');
    const many = Array.from({ length: MAX_SOCKETS_PER_USER * 3 }, () => open(m.token));
    const results = await Promise.all(many.map((c) => c.ready));
    const connected = results.filter((r) => r === 'connected').length;
    for (const c of many) c.s.close();
    assert.ok(connected <= MAX_SOCKETS_PER_USER, `cap exceeded: ${connected} parallel connections accepted`);
  });
});

/* ---------------------------------- H-2 ---------------------------------- */

describe('H-2: further access attempts', () => {
  test('invite consumption by a removed member / existing PENDING / sub-group invite for parent', async () => {
    const owner = await member('own');
    const outsider = await member('out');
    const parent = await community('PRIVATE', owner);
    const sub = await prisma.community.create({ data: { slug: `r2s-${stamp}-${counter}`, name: `R2 sub ${counter}`, kind: 'GROUP', parentId: parent.id, accessType: 'PRIVATE', status: 'PUBLISHED', chatEnabled: true, createdById: owner.id, members: { create: { userId: owner.id, role: 'ADMIN', status: 'ACTIVE' } } } });
    const inv = await api.request('POST', `/community/groups/${sub.slug}/invites`, { token: owner.token, body: { days: 1 } });
    assert.equal(inv.status, 201);
    // A sub-group invite must not open the PRIVATE parent, nor the sub-group for a non-parent-member.
    for (const path of [`/community/groups/${parent.slug}/join`, `/community/groups/${sub.slug}/join`]) {
      const r = await api.request('POST', path, { token: outsider.token, body: { invite: inv.body.token } });
      assert.notEqual(r.status, 200, `${path} accepted a sub-group invite: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await row(parent.id, outsider.id))?.status ?? null, null);
    assert.equal((await row(sub.id, outsider.id))?.status ?? null, null);
  });

  test('APPROVAL sub-group under PRIVATE parent: parent member requests, then leaves parent; group admin cannot accept afterwards', async () => {
    const owner = await member('own');
    const groupAdmin = await member('gad');
    const x = await member('xx');
    const parent = await community('PRIVATE', owner);
    for (const u of [groupAdmin, x]) await prisma.communityMember.create({ data: { communityId: parent.id, userId: u.id, status: 'ACTIVE' } });
    const sub = await prisma.community.create({ data: { slug: `r2s-${stamp}-${counter}b`, name: `R2 sub b ${counter}`, kind: 'GROUP', parentId: parent.id, accessType: 'APPROVAL', status: 'PUBLISHED', chatEnabled: true, createdById: groupAdmin.id, members: { create: { userId: groupAdmin.id, role: 'ADMIN', status: 'ACTIVE' } } } });
    const req1 = await api.request('POST', `/community/groups/${sub.slug}/join`, { token: x.token, body: {} });
    assert.equal(req1.body.status, 'PENDING');
    // x is removed from the parent by its owner (route), then the sub-group admin tries all accept paths.
    assert.equal((await api.request('POST', `/community/xp/communities/${parent.slug}/roles`, { token: owner.token, body: { userId: x.id, role: 'REMOVE' } })).status, 200);
    const a1 = await api.request('POST', `/community/groups/${sub.slug}/requests/${x.id}`, { token: groupAdmin.token, body: { accept: true } });
    const a2 = await api.request('POST', `/community/study-groups/${sub.slug}/members/${x.id}`, { token: groupAdmin.token, body: { action: 'approve' } });
    const a3 = await api.request('POST', `/community/xp/communities/${sub.slug}/add`, { token: groupAdmin.token, body: { username: x.username } });
    assert.notEqual((await row(sub.id, x.id))?.status, 'ACTIVE', `removed-from-parent person became ACTIVE in sub-group (${a1.status}/${a2.status}/${a3.status})`);
  });

  test('a removed sub-group ADMIN (row REMOVED, role cleared) cannot use group-manager routes', async () => {
    const owner = await member('own');
    const gadm = await member('gad');
    const victim = await member('vic');
    const c = await community('APPROVAL', owner);
    await prisma.communityMember.create({ data: { communityId: c.id, userId: gadm.id, status: 'ACTIVE', role: 'ADMIN' } });
    await prisma.communityMember.create({ data: { communityId: c.id, userId: victim.id, status: 'PENDING' } });
    // owner demotes by declining the admin through staff path with role kept? emulate a LEFT-with-role row
    await prisma.communityMember.update({ where: { communityId_userId: { communityId: c.id, userId: gadm.id } }, data: { status: 'LEFT' } });
    const checks = await Promise.all([
      api.request('POST', `/community/groups/${c.slug}/requests/${victim.id}`, { token: gadm.token, body: { accept: true } }),
      api.request('POST', `/community/study-groups/${c.slug}/members/${victim.id}`, { token: gadm.token, body: { action: 'approve' } }),
      api.request('POST', `/community/groups/${c.slug}/invites`, { token: gadm.token, body: {} }),
      api.request('PUT', `/community/groups/${c.slug}/visibility`, { token: gadm.token, body: { visibility: 'PUBLIC', joinMode: 'INSTANT' } }),
      api.request('POST', `/community/xp/communities/${c.slug}/add`, { token: gadm.token, body: { username: victim.username } }),
    ]);
    for (const r of checks) assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await row(c.id, victim.id))?.status, 'PENDING');
    assert.equal((await prisma.community.findUnique({ where: { id: c.id } }))?.accessType, 'APPROVAL');
  });

  test('race: removal racing a FREE re-join never leaves the removed member ACTIVE (20 trials)', async () => {
    const owner = await member('own');
    let bad = 0;
    for (let trial = 0; trial < 20; trial++) {
      const x = await member('rx');
      const c = await community('FREE', owner);
      const ops = [
        ...Array.from({ length: 4 }, () => api.request('POST', `/community/groups/${c.slug}/join`, { token: x.token, body: {} })),
        (async () => { await settle(trial % 5); return api.request('POST', `/cc/communities/${c.id}/members/${x.id}/role`, { token: admin, body: { role: 'REMOVE' } }); })(),
        ...Array.from({ length: 4 }, () => api.request('POST', `/community/xp/communities/${c.slug}/join`, { token: x.token })),
      ];
      await Promise.all(ops);
      if ((await row(c.id, x.id))?.status === 'ACTIVE') bad += 1;
    }
    console.log(`[r2] race trials ending ACTIVE after a completed REMOVE: ${bad}/20`);
    assert.equal(bad, 0, `removed member ended ACTIVE in ${bad}/20 trials`);
  });
});
