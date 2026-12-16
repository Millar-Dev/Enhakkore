import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime, disconnectSession, disconnectUser, revalidateUserSockets } from '../src/realtime/socket';
import { ACCOUNTS, prisma, startApi, waitFor, type Api } from './helpers';

/**
 * Audit H-1, M-1, M-2 (realtime) and L-18: malformed socket payloads must not crash
 * the process; the handshake uses the REST session checks; open sockets close on
 * logout, revocation, suspension and password change; banned members cannot join;
 * typing respects blocks and silences; one connection cannot flood the server.
 */
let api: Api;
let server: http.Server;
let base = '';
let admin = '';
let counter = 0;
const stamp = Date.now().toString(36).slice(-5);
const sockets: Socket[] = [];
const rejections: unknown[] = [];
const onRejection = (reason: unknown) => rejections.push(reason);

interface M { token: string; id: string; email: string }

async function member(prefix: string): Promise<M> {
  counter += 1;
  const email = `${prefix}-${stamp}-${counter}@test.local`;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const result = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username },
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return { token: result.body.token as string, id: result.body.user.id as string, email };
}

async function signIn(email: string, password = 'TestPass-123'): Promise<string> {
  const result = await api.request('POST', '/auth/login', { body: { email, password } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.token as string;
}

function open(token: string | unknown, namespace = '') {
  const s = connect(`${base}${namespace}`, { path: '/realtime', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const events: { name: string; payload: unknown }[] = [];
  s.onAny((name: string, payload: unknown) => events.push({ name, payload }));
  const result = new Promise<string>((resolve) => {
    const t = setTimeout(() => resolve('timeout'), 5000);
    s.once('connect', () => { clearTimeout(t); resolve('connected'); });
    s.once('connect_error', (e) => { clearTimeout(t); resolve(`error:${e.message}`); });
  });
  outcomes.set(s, result);
  return { s, events };
}

const outcomes = new WeakMap<Socket, Promise<string>>();
/** Resolves 'connected' or the connect_error message. */
function outcome(s: Socket) {
  return outcomes.get(s)!;
}

function closed(s: Socket, ms = 5000) {
  return new Promise<string>((resolve, reject) => {
    if (!s.connected) return resolve('already');
    const t = setTimeout(() => reject(new Error('socket was not disconnected')), ms);
    s.once('disconnect', (reason) => { clearTimeout(t); resolve(reason); });
  });
}

const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

function ackOf(s: Socket, event: string, payload: unknown, ms = 3000) {
  return new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ack for ${event}`)), ms);
    s.emit(event, payload, (r: { ok: boolean; error?: string }) => { clearTimeout(t); resolve(r); });
  });
}

async function chatWith(...members: M[]) {
  const conversation = await prisma.conversation.create({ data: { title: `Safety ${stamp} ${counter}`, kind: 'GROUP' } });
  for (const m of members) await prisma.conversationMember.create({ data: { conversationId: conversation.id, userId: m.id } });
  return conversation.id;
}

async function joined(s: Socket, conversationId: string) {
  const r = await ackOf(s, 'conversation:join', conversationId);
  assert.deepEqual(r, { ok: true });
}

before(async () => {
  process.on('unhandledRejection', onRejection);
  api = await startApi();
  admin = await api.login(ACCOUNTS.admin);
  server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  process.off('unhandledRejection', onRejection);
  for (const s of sockets) s.close();
  await new Promise((r) => server.close(r));
  await api.close();
});

describe('H-1: malformed socket payloads', () => {
  const longText = 'x'.repeat(10_000);
  const payloads: [string, unknown][] = [
    ['{}', {}],
    ['null', null],
    ['123', 123],
    ['[]', []],
    ['long string', longText],
    ['object with toString', { toString: () => 'abc', valueOf: () => 'abc', id: 'abc' }],
    ['nested', { conversationId: { $ne: null } }],
    ['bad characters', 'abc def/../$'],
  ];

  test('every chat event survives every malformed payload, acks invalid_payload, and the server keeps serving', async () => {
    const a = await member('rsa');
    const b = await member('rsb');
    const chatId = await chatWith(a, b);
    const bad = open(a.token);
    assert.equal(await outcome(bad.s), 'connected');

    for (const event of ['conversation:join', 'conversation:leave', 'conversation:typing']) {
      for (const [label, payload] of payloads) {
        const r = await ackOf(bad.s, event, payload);
        assert.deepEqual(r, { ok: false, error: 'invalid_payload' }, `${event} ${label}`);
      }
      bad.s.emit(event); // no payload at all, no ack
      bad.s.emit(event, undefined, 'extra', 42);
    }
    await settle();
    assert.ok(bad.s.connected, 'the sender itself stays connected');

    // Same for the public live-scores namespace.
    const sports = open(undefined, '/sports');
    assert.equal(await outcome(sports.s), 'connected');
    for (const event of ['watch', 'unwatch']) {
      for (const [label, payload] of payloads) {
        if (event === 'unwatch' && label === 'bad characters') continue; // a string room name: leaving it is harmless
        const r = await ackOf(sports.s, event, payload);
        assert.deepEqual(r, { ok: false, error: 'invalid_payload' }, `${event} ${label}`);
      }
      sports.s.emit(event);
    }
    // Over-sized frames are refused at the transport (that connection closes), not processed.
    const huge = open(a.token);
    assert.equal(await outcome(huge.s), 'connected');
    huge.s.emit('conversation:join', 'y'.repeat(200_000));
    await closed(huge.s);

    // The process is alive and a normal client still works.
    const good = open(b.token);
    assert.equal(await outcome(good.s), 'connected');
    await joined(good.s, chatId);
    // The malformed sender spent its burst; a fresh connection of the same member works normally.
    const typist = open(a.token);
    assert.equal(await outcome(typist.s), 'connected');
    await joined(typist.s, chatId);
    const typing = waitFor(() => good.events.find((e) => e.name === 'conversation:typing'), 3000);
    typist.s.emit('conversation:typing', chatId);
    assert.deepEqual((await typing).payload, { conversationId: chatId, userId: a.id });
    assert.equal((await api.request('GET', '/health')).status, 200);
    assert.equal(rejections.length, 0, `unhandled rejections: ${rejections.map(String).join('; ')}`);
  });

  test('a database failure inside a handler is caught, not thrown out of the process', async () => {
    const a = await member('rsd');
    const s = open(a.token);
    assert.equal(await outcome(s.s), 'connected');
    // A well-formed id that does not exist: handled, answered, no crash.
    assert.deepEqual(await ackOf(s.s, 'conversation:join', 'doesnotexist0000000000000'), { ok: false, error: 'not_member' });
    assert.ok(s.events.some((e) => e.name === 'conversation:error'));
    assert.equal(rejections.length, 0);
  });
});

describe('M-1: handshake uses the REST session checks', () => {
  test('a signed-out, expired, suspended or garbage token cannot connect', async () => {
    const a = await member('rsh');
    const loggedOut = await signIn(a.email);
    assert.equal((await api.request('POST', '/auth/logout', { token: loggedOut })).status, 200);
    assert.equal(await outcome(open(loggedOut).s), 'error:unauthorized');

    const expiring = await signIn(a.email);
    const sid = JSON.parse(Buffer.from(expiring.split('.')[1]!, 'base64url').toString()).sid as string;
    await prisma.session.update({ where: { id: sid }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await outcome(open(expiring).s), 'error:unauthorized');

    for (const junk of ['', 'not-a-jwt', 123, { token: 'x' }, 'a'.repeat(10_000)]) {
      assert.equal(await outcome(open(junk).s), 'error:unauthorized', `junk ${JSON.stringify(junk).slice(0, 20)}`);
    }

    // The account's own first token still works until it is suspended.
    assert.equal(await outcome(open(a.token).s), 'connected');
    await prisma.user.update({ where: { id: a.id }, data: { status: 'SUSPENDED' } });
    assert.equal(await outcome(open(a.token).s), 'error:unauthorized');
    await prisma.user.update({ where: { id: a.id }, data: { status: 'ACTIVE' } });
  });
});

describe('M-1: open sockets close when the session ends', () => {
  test('logout closes that device only', async () => {
    const a = await member('rsl');
    const other = await signIn(a.email);
    const phone = open(a.token);
    const laptop = open(other);
    assert.equal(await outcome(phone.s), 'connected');
    assert.equal(await outcome(laptop.s), 'connected');
    const gone = closed(phone.s);
    assert.equal((await api.request('POST', '/auth/logout', { token: a.token })).status, 200);
    assert.equal(await gone, 'io server disconnect');
    await settle();
    assert.ok(laptop.s.connected, 'the other device stays connected');
  });

  test('"sign out other devices" closes the others and keeps this one', async () => {
    const a = await member('rso');
    const other = await signIn(a.email);
    const here = open(a.token);
    const there = open(other);
    assert.equal(await outcome(here.s), 'connected');
    assert.equal(await outcome(there.s), 'connected');
    const gone = closed(there.s);
    assert.equal((await api.request('POST', '/me/sessions/others/revoke', { token: a.token })).status, 200);
    assert.equal(await gone, 'io server disconnect');
    await settle();
    assert.ok(here.s.connected);
  });

  test('suspension from the control centre closes every device at once', async () => {
    const a = await member('rss');
    const s1 = open(a.token);
    const s2 = open(await signIn(a.email));
    assert.equal(await outcome(s1.s), 'connected');
    assert.equal(await outcome(s2.s), 'connected');
    const gone = Promise.all([closed(s1.s), closed(s2.s)]);
    const r = await api.request('POST', `/cc/people/members/${a.id}/status`, { token: admin, body: { status: 'SUSPENDED', reason: 'Safety test' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await gone, ['io server disconnect', 'io server disconnect']);
  });

  test('a revoked session (security centre) and a password change close the old connections', async () => {
    const a = await member('rsp');
    const revoked = await signIn(a.email);
    const sid = JSON.parse(Buffer.from(revoked.split('.')[1]!, 'base64url').toString()).sid as string;
    const r1 = open(revoked);
    assert.equal(await outcome(r1.s), 'connected');
    const gone1 = closed(r1.s);
    assert.equal((await api.request('POST', `/cc/people/security/sessions/${sid}/revoke`, { token: admin })).status, 200);
    assert.equal(await gone1, 'io server disconnect');

    const old = open(a.token);
    assert.equal(await outcome(old.s), 'connected');
    await settle(1100); // tokens carry whole seconds; a token from the same second as the change stays valid by design
    const gone2 = closed(old.s);
    const changed = await api.request('POST', '/auth/password', { token: a.token, body: { currentPassword: 'TestPass-123', newPassword: 'NewPass-4567' } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(await gone2, 'io server disconnect');
    // The new token connects.
    assert.equal(await outcome(open(changed.body.token).s), 'connected');
  });

  test('the helpers are safe to call with nothing to do', async () => {
    await disconnectUser('');
    await disconnectSession('nope');
    await revalidateUserSockets('nobody');
  });
});

describe('M-2 / L-18: bans, silences and blocks', () => {
  test('a banned member cannot join the live channel', async () => {
    const a = await member('rsban');
    const b = await member('rsok');
    const chatId = await chatWith(a, b);
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: chatId, userId: a.id } }, data: { bannedAt: new Date() } });
    const s = open(a.token);
    assert.equal(await outcome(s.s), 'connected');
    assert.deepEqual(await ackOf(s.s, 'conversation:join', chatId), { ok: false, error: 'not_member' });
    assert.ok(s.events.some((e) => e.name === 'conversation:error'));
    // Plain clients (no ack) are refused the same way.
    s.s.emit('conversation:join', chatId);
    await settle();
    assert.ok(!s.events.some((e) => e.name === 'conversation:joined'));
  });

  test('typing is not relayed between blocked members, from silenced members, or after a ban', async () => {
    const typist = await member('rsty');
    const blocker = await member('rsbl');
    const friend = await member('rsfr');
    const chatId = await chatWith(typist, blocker, friend);
    assert.equal((await api.request('POST', '/community/blocks', { token: blocker.token, body: { userId: typist.id } })).status, 201);
    const t = open(typist.token);
    const bl = open(blocker.token);
    const fr = open(friend.token);
    for (const c of [t, bl, fr]) assert.equal(await outcome(c.s), 'connected');
    for (const c of [t, bl, fr]) await joined(c.s, chatId);

    t.s.emit('conversation:typing', chatId);
    await waitFor(() => fr.events.find((e) => e.name === 'conversation:typing'), 3000);
    await settle();
    assert.ok(!bl.events.some((e) => e.name === 'conversation:typing'), 'the blocker does not see the typing signal');

    // The blocker typing is not shown to the person they blocked either.
    fr.events.length = 0;
    bl.s.emit('conversation:typing', chatId);
    await waitFor(() => fr.events.find((e) => e.name === 'conversation:typing'), 3000);
    await settle();
    assert.ok(!t.events.some((e) => e.name === 'conversation:typing' && (e.payload as { userId: string }).userId === blocker.id));

    // Silenced: no typing signal at all.
    fr.events.length = 0;
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: chatId, userId: typist.id } }, data: { silencedUntil: new Date(Date.now() + 3_600_000) } });
    t.s.emit('conversation:typing', chatId);
    await settle(400);
    assert.ok(!fr.events.some((e) => e.name === 'conversation:typing'), 'silenced member typing is not relayed');

    // Banned while connected: typing is dropped and they lose the room.
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: chatId, userId: typist.id } }, data: { silencedUntil: null, bannedAt: new Date() } });
    t.s.emit('conversation:typing', chatId);
    await settle(400);
    assert.ok(!fr.events.some((e) => e.name === 'conversation:typing'), 'banned member typing is not relayed');
  });
});

describe('flood protection', () => {
  test('a flooding connection is throttled, then cut off; others are unaffected', async () => {
    const a = await member('rsfl');
    const b = await member('rsfm');
    const chatId = await chatWith(a, b);
    const flood = open(a.token);
    assert.equal(await outcome(flood.s), 'connected');
    // A burst: only the bucket's worth is processed, the rest is refused.
    const answers: { ok: boolean; error?: string }[] = [];
    for (let i = 0; i < 60; i += 1) flood.s.emit('conversation:join', chatId, (r: { ok: boolean; error?: string }) => answers.push(r));
    await waitFor(() => (answers.length === 60 ? true : undefined), 5000);
    const served = answers.filter((r) => r.ok).length;
    const limited = answers.filter((r) => r.error === 'rate_limited').length;
    assert.ok(served >= 25 && served <= 35, `served ${served} of 60 joins`);
    assert.equal(served + limited, 60);
    // Keeping on flooding gets the connection closed.
    const gone = closed(flood.s, 10_000);
    for (let i = 0; i < 400; i += 1) flood.s.emit('conversation:join', chatId);
    assert.equal(await gone, 'io server disconnect');

    const calm = open(b.token);
    assert.equal(await outcome(calm.s), 'connected');
    await joined(calm.s, chatId);
    assert.equal(rejections.length, 0);
  });
});
