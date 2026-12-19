import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Socket } from 'socket.io-client';
import { ACCOUNTS, DEMO_PASSWORD, invitationLinkFor, prisma } from './helpers';
import { dobFor, eventually, harness, settle, type Harness, type Member } from './p1-child-helpers';

/**
 * Follow-up to A2-3: a socket already in a match (or gaming invitation) chat room no longer keeps
 * receiving after its access is lost. Before, posting and typing were refused but the socket stayed in
 * the room, so it went on receiving message:new (for example from staff, or from the other guests of an
 * invitation) and typing signals.
 *
 * Now every live copy in these chats is sent only to sockets that pass the conversation:join rules at
 * that moment; a socket that fails is taken off the channel. Covered: players and staff, and every way
 * access ends: an age change by birthday or by approved correction, removal (a seat removed, a guild
 * Leader stepping down), the match being closed, and a staff permission taken away.
 */
let h: Harness;
let admin = '';
let adminReauth = '';
let gameId = '';
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function dobYearsAgo(years: number, days = 0, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate() + days));
}

type Live = { s: Socket; events: { name: string; payload: any }[] };

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await h.api.request('POST', '/cc/people/staff', { token: admin, headers: { 'X-Reauth': adminReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await h.api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, roleId: role.id, token: await h.api.login(email, password) };
}

async function playerMatch(home: Member, away: Member) {
  const match = await prisma.gameMatch.create({ data: { kind: 'PLAYER', gameId, status: 'ACCEPTED', homeUserId: home.id, awayUserId: away.id, createdById: home.id } });
  const chat = await prisma.conversation.create({ data: { subjectType: 'GAME_MATCH', subjectId: match.id, title: 'match', kind: 'GROUP', members: { create: [{ userId: home.id }, { userId: away.id }] } } });
  await prisma.gameMatch.update({ where: { id: match.id }, data: { conversationId: chat.id } });
  return { match, chat: chat.id };
}

const post = (token: string, chat: string, body: string) => h.api.request('POST', `/experience-chats/${chat}/messages`, { token, body: { body } });

/** Opens a socket for `token`, visits the chat over REST (so a staff seat exists) and joins its live channel. */
async function live(token: string, chat: string): Promise<Live> {
  const view = await h.api.request('GET', `/experience-chats/${chat}`, { token });
  assert.equal(view.status, 200, JSON.stringify(view.body));
  const l = await h.open(token);
  assert.deepEqual(await h.join(l.s, chat), { ok: true });
  return l;
}

const got = (l: Live, text: string) => l.events.some((e) => e.name === 'message:new' && e.payload?.message?.body === text);
const typingFrom = (l: Live, chat: string, userId: string) => l.events.filter((e) => e.name === 'conversation:typing' && e.payload?.conversationId === chat && e.payload?.userId === userId).length;
const typing = (l: Live, chat: string) => l.s.timeout(4000).emitWithAck('conversation:typing', chat).catch((e: Error) => ({ ok: false, error: `no ack: ${e.message}` })) as Promise<{ ok: boolean; error?: string }>;

/** Posts `text` as `token` and checks who receives it live. */
async function deliver(token: string, chat: string, text: string, receivers: Live[], excluded: Live[]) {
  const sent = await post(token, chat, text);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  for (const r of receivers) assert.ok(await eventually(() => got(r, text)), `expected live copy of "${text}"`);
  await settle(400);
  for (const x of excluded) assert.equal(got(x, text), false, `a socket without access received "${text}"`);
}

before(async () => {
  h = await harness('ms');
  admin = await h.api.login(ACCOUNTS.admin);
  const step = await h.api.request('POST', '/auth/reauth', { token: admin, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  adminReauth = step.body.reauthToken;
  const game = await prisma.category.findFirstOrThrow({ where: { kind: 'GAME', slug: 'efootball' } });
  gameId = game.id;
  await prisma.gameConfig.upsert({ where: { categoryId: gameId }, create: { categoryId: gameId, supportsGuilds: true, modes: JSON.stringify([{ key: '1V1', label: '1 v 1 online' }]) }, update: {} });
});
after(async () => {
  await h.close();
});

describe('match sockets after an age change', () => {
  test('16th birthday (nothing else changes): both players stop receiving staff messages and typing; staff still receive', async () => {
    const a = await h.member('msa', 15);
    const b = await h.member('msb', 14);
    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const { chat } = await playerMatch(a, b);
    const staff = await staffWith('ms-gm', ['gaming.view', 'gaming.edit']);
    const [la, lb, ls] = [await live(a.token, chat), await live(b.token, chat), await live(staff.token, chat)];
    await deliver(staff.token, chat, 'before the birthday', [la, lb], []);

    await prisma.user.update({ where: { id: a.id }, data: { dateOfBirth: dobYearsAgo(16) } });
    await deliver(staff.token, chat, 'after the birthday', [ls], [la, lb]);
    assert.deepEqual(await typing(ls, chat), { ok: true }, 'staff keep the live channel');
    await settle(300);
    assert.equal(typingFrom(la, chat, staff.id) + typingFrom(lb, chat, staff.id), 0, 'players no longer hear typing');
    for (const p of [la, lb]) assert.equal((await typing(p, chat)).ok, false, 'players cannot signal typing');
  });

  test('approved correction: the OTHER player (whose seat was not touched) stops receiving too', async () => {
    const a = await h.member('msc', 14);
    const b = await h.member('msd', 14);
    const { chat } = await playerMatch(a, b);
    const staff = await staffWith('ms-gm2', ['gaming.view', 'gaming.edit']);
    const [la, lb, ls] = [await live(a.token, chat), await live(b.token, chat), await live(staff.token, chat)];
    await deliver(staff.token, chat, 'before the correction', [la, lb], []);

    const req = await h.api.request('POST', '/me/date-of-birth/correction', { token: a.token, body: { dateOfBirth: dobFor(30), reason: 'I typed the wrong year when I signed up.' } });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    assert.equal((await h.api.request('POST', `/cc/age-reviews/${req.body.id}/approve`, { token: admin, body: { note: 'checked' } })).status, 200);
    await deliver(staff.token, chat, 'after the correction', [ls], [la, lb]);
  });

  test('gaming invitation: a guest whose 16th birthday arrives stops receiving the under-16 chat; the others carry on', async () => {
    const host = await h.member('mse', 14);
    const g1 = await h.member('msf', 15);
    const g2 = await h.member('msg', 13);
    await prisma.user.update({ where: { id: g1.id }, data: { dateOfBirth: dobYearsAgo(16, 1) } });
    const invite = await prisma.gameInvite.create({ data: { kind: 'FRIENDS', requesterId: host.id, game: 'eFootball', platform: 'PlayStation', slotsNeeded: 2, slotsRemaining: 0, expiresAt: new Date(Date.now() + 3 * 3600_000), status: 'FULL' } });
    const conv = await prisma.conversation.create({ data: { kind: 'GAMING', subjectType: 'GAME_INVITE', subjectId: invite.id, title: 'invite', expiresAt: new Date(Date.now() + 15 * 3600_000), members: { create: [{ userId: host.id, role: 'ORGANIZER' }, { userId: g1.id }, { userId: g2.id }] } } });
    await prisma.gameInvite.update({ where: { id: invite.id }, data: { conversationId: conv.id } });
    await prisma.gameInviteResponse.createMany({ data: [{ inviteId: invite.id, userId: g1.id, status: 'ACCEPTED' }, { inviteId: invite.id, userId: g2.id, status: 'ACCEPTED' }] });
    const [lh, l1, l2] = [await live(host.token, conv.id), await live(g1.token, conv.id), await live(g2.token, conv.id)];
    await deliver(host.token, conv.id, 'invite before', [l1, l2], []);

    await prisma.user.update({ where: { id: g1.id }, data: { dateOfBirth: dobYearsAgo(16) } });
    await deliver(host.token, conv.id, 'invite after', [l2], [l1]);
    assert.deepEqual(await typing(lh, conv.id), { ok: true });
    await settle(300);
    assert.ok(typingFrom(l2, conv.id, host.id) >= 1, 'the remaining guest hears typing');
    assert.equal(typingFrom(l1, conv.id, host.id), 0, 'the guest who crossed does not');
    assert.equal((await typing(l1, conv.id)).ok, false, 'and cannot signal typing');
  });
});

describe('match sockets after removal', () => {
  test('a seat removed by a path that did not take the socket off the channel: the next live copy skips it', async () => {
    const a = await h.member('msh', 20);
    const b = await h.member('msi', 22);
    const { chat } = await playerMatch(a, b);
    const [la, lb] = [await live(a.token, chat), await live(b.token, chat)];
    await prisma.conversationMember.updateMany({ where: { conversationId: chat, userId: b.id }, data: { bannedAt: new Date() } });
    await deliver(a.token, chat, 'after removal', [la], [lb]);
  });

  test('guild match: a Leader who steps down (no roster place) stops receiving; roster players carry on', async () => {
    const leaderA = await h.member('msj', 30);
    const leaderB = await h.member('msk', 31);
    const p1 = await h.member('msl', 25);
    const p2 = await h.member('msm', 26);
    const stamp = uniq();
    const home = await prisma.gamingGroup.create({ data: { slug: `ms-home-${stamp}`, kind: 'GUILD', name: 'MS Home', ownerId: leaderA.id, gameId, verification: 'VERIFIED' } });
    const away = await prisma.gamingGroup.create({ data: { slug: `ms-away-${stamp}`, kind: 'GUILD', name: 'MS Away', ownerId: leaderB.id, gameId, verification: 'VERIFIED' } });
    await prisma.gamingGroupMember.createMany({ data: [{ groupId: home.id, userId: leaderA.id, role: 'OWNER', status: 'ACTIVE' }, { groupId: away.id, userId: leaderB.id, role: 'OWNER', status: 'ACTIVE' }] });
    const match = await prisma.gameMatch.create({ data: { kind: 'GUILD', gameId, status: 'ACCEPTED', homeGuildId: home.id, awayGuildId: away.id, createdById: leaderA.id } });
    await prisma.gameMatchRoster.createMany({ data: [{ matchId: match.id, side: 'HOME', userId: p1.id }, { matchId: match.id, side: 'AWAY', userId: p2.id }] });
    const chat = await prisma.conversation.create({ data: { subjectType: 'GAME_MATCH', subjectId: match.id, title: 'guild match', kind: 'GROUP', members: { create: [{ userId: p1.id }, { userId: p2.id }, { userId: leaderA.id }] } } });
    await prisma.gameMatch.update({ where: { id: match.id }, data: { conversationId: chat.id } });
    const [l1, l2, lL] = [await live(p1.token, chat.id), await live(p2.token, chat.id), await live(leaderA.token, chat.id)];
    await deliver(p1.token, chat.id, 'guild before', [l2, lL], []);

    await prisma.gamingGroupMember.updateMany({ where: { groupId: home.id, userId: leaderA.id }, data: { role: 'MEMBER' } });
    await deliver(p1.token, chat.id, 'guild after', [l2], [lL]);
  });
});

describe('match sockets after the match is closed', () => {
  test('a player cancels: both players are taken off the channel at once (no typing either way); staff keep moderation access', async () => {
    const a = await h.member('msn', 20);
    const b = await h.member('mso', 21);
    const { match, chat } = await playerMatch(a, b);
    const staff = await staffWith('ms-gm3', ['gaming.view', 'gaming.edit']);
    const [la, lb, ls] = [await live(a.token, chat), await live(b.token, chat), await live(staff.token, chat)];
    await deliver(a.token, chat, 'before closing', [lb, ls], []);

    const cancel = await h.api.request('POST', `/gaming/challenges/${match.id}/cancel`, { token: a.token });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.deepEqual(await typing(ls, chat), { ok: true }, 'staff still on the channel');
    await settle(300);
    assert.equal(typingFrom(la, chat, staff.id) + typingFrom(lb, chat, staff.id), 0, 'players hear nothing more');
    for (const p of [la, lb]) assert.equal((await typing(p, chat)).ok, false);
    for (const p of [la, lb]) assert.equal((await h.join(p.s, chat)).ok, false, 'players cannot re-join a closed match');
  });
});

describe('staff sockets after a permission is taken away', () => {
  test('a staff member whose gaming.edit is removed stops receiving the match chat at once; players carry on', async () => {
    const a = await h.member('msp', 20);
    const b = await h.member('msq', 21);
    const { chat } = await playerMatch(a, b);
    const staff = await staffWith('ms-gm4', ['gaming.view', 'gaming.edit']);
    const [la, lb, ls] = [await live(a.token, chat), await live(b.token, chat), await live(staff.token, chat)];
    await deliver(a.token, chat, 'staff before', [lb, ls], []);

    await prisma.adminRole.update({ where: { id: staff.roleId }, data: { permissions: JSON.stringify(['gaming.view']) } });
    await deliver(a.token, chat, 'staff after', [lb], [ls]);
    assert.deepEqual(await typing(la, chat), { ok: true });
    await settle(300);
    assert.equal(typingFrom(ls, chat, a.id), 0, 'no typing to former staff either');
    assert.equal((await typing(ls, chat)).ok, false);
  });
});

describe('legitimate use is unchanged', () => {
  test('players and staff with access receive every live copy and typing', async () => {
    const a = await h.member('msr', 14);
    const b = await h.member('mss', 15);
    const { chat } = await playerMatch(a, b);
    const staff = await staffWith('ms-gm5', ['gaming.view', 'gaming.edit']);
    const [la, lb, ls] = [await live(a.token, chat), await live(b.token, chat), await live(staff.token, chat)];
    await deliver(a.token, chat, 'gg 1', [lb, ls], []);
    await deliver(b.token, chat, 'gg 2', [la, ls], []);
    await deliver(staff.token, chat, 'play fair', [la, lb], []);
    assert.deepEqual(await typing(la, chat), { ok: true });
    assert.ok(await eventually(() => typingFrom(lb, chat, a.id) >= 1 && typingFrom(ls, chat, a.id) >= 1));
  });
});
