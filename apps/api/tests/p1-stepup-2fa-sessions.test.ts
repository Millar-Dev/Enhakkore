import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import { after, before, describe, test } from 'node:test';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachRealtime } from '../src/realtime/socket';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { prisma, startApi, waitFor, type Api } from './helpers';

/**
 * P1 / A6: turning on two-factor sign-in and signing other devices out need
 * step-up (a full sign-in in the last 10 minutes, or an X-Reauth token from
 * POST /auth/reauth). Before the fix, a stolen or renewed session could turn
 * on 2FA (locking the holder out, since email reset now needs the code) and
 * sign the holder out everywhere, with no password.
 *
 * Also: enabling 2FA signs every other session out and closes their sockets,
 * and the holder is told (email + in-app) about 2FA on/off and other devices
 * being signed out. Signing out THIS device stays free.
 */

let api: Api;
let server: http.Server;
let base = '';
const sockets: Socket[] = [];

before(async () => {
  api = await startApi();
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

const PASSWORD = 'TestPass-123';
const sidOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).sid as string;

/** Makes a session look like it was opened an hour ago, so it is no longer a recent full sign-in. */
async function ageSession(token: string) {
  await prisma.session.update({ where: { id: sidOf(token) }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
}
async function forgetTotpStep(userId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${userId}` } });
}
async function signIn(email: string, password = PASSWORD, code?: string) {
  const r = await api.request('POST', '/auth/login', { body: { email, password, ...(code ? { code } : {}) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}
async function reauth(token: string, password = PASSWORD, code?: string) {
  const r = await api.request('POST', '/auth/reauth', { token, body: { password, ...(code ? { code } : {}) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { 'x-reauth': r.body.reauthToken as string };
}
/** A member whose only session is an hour old (not a recent full sign-in). */
async function staleMember(prefix: string) {
  const m = await api.register(prefix);
  await ageSession(m.token);
  return m;
}

function open(token: string) {
  const s = connect(base, { path: '/realtime', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const connected = new Promise<string>((resolve) => {
    const t = setTimeout(() => resolve('timeout'), 5000);
    s.once('connect', () => { clearTimeout(t); resolve('connected'); });
    s.once('connect_error', (e) => { clearTimeout(t); resolve(`error:${e.message}`); });
  });
  return { s, connected };
}
function closed(s: Socket, ms = 5000) {
  return new Promise<string>((resolve, reject) => {
    if (!s.connected) return resolve('already');
    const t = setTimeout(() => reject(new Error('socket was not disconnected')), ms);
    s.once('disconnect', (reason) => { clearTimeout(t); resolve(reason); });
  });
}
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

async function noticesFor(userId: string, title: RegExp) {
  const rows = await prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return rows.filter((row) => title.test(row.title));
}
const mailsTo = (email: string, subject: RegExp) => testOutbox.filter((mail) => mail.to === email && subject.test(mail.subject));

/* ------------------------------------------------------------------------- */

describe('A6 reproduction (regression of sec-final-area3 "STILL: a session that is NOT a recent full sign-in can turn on 2FA")', () => {
  test('a renewed session can no longer turn on 2FA; the holder still signs in with the password alone', async () => {
    const victim = await api.register('p1s-renew');
    // A renewed session never counts as a recent full sign-in (assertRecentAuth).
    const renewed = await api.request('POST', '/auth/session/renew', { token: victim.token });
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    const stolen = renewed.body.token as string;

    const setup = await api.request('POST', '/auth/2fa/setup', { token: stolen, body: {} });
    assert.equal(setup.status, 403, JSON.stringify(setup.body));
    assert.equal(setup.body.error.code, 'reauth_required');
    // Even with a secret planted some other way, enable is refused before the code is checked.
    const enable = await api.request('POST', '/auth/2fa/enable', { token: stolen, body: { code: '123456' } });
    assert.equal(enable.status, 403);
    assert.equal(enable.body.error.code, 'reauth_required');

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: victim.id } });
    assert.equal(stored.totpEnabled, false);
    assert.equal(stored.totpSecret, null, 'setup wrote nothing');
    // The holder, knowing only their password, still signs in.
    const login = await api.request('POST', '/auth/login', { body: { email: victim.email, password: PASSWORD } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
  });

  test('a renewed session cannot sign the holder out everywhere', async () => {
    const victim = await api.register('p1s-renew-out');
    const laptop = await signIn(victim.email);
    const renewed = await api.request('POST', '/auth/session/renew', { token: victim.token });
    const stolen = renewed.body.token as string;
    const r = await api.request('POST', '/me/sessions/others/revoke', { token: stolen });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'reauth_required');
    const one = await api.request('POST', `/me/sessions/${sidOf(laptop)}/revoke`, { token: stolen });
    assert.equal(one.status, 403);
    assert.equal((await api.request('GET', '/auth/session', { token: laptop })).status, 200, 'the laptop is still signed in');
  });
});

describe('2FA setup and enable need step-up', () => {
  test('an old session gets 403 reauth_required; with an X-Reauth token it works', async () => {
    const m = await staleMember('p1s-old');
    const refused = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {} });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'reauth_required');

    const step = await reauth(m.token);
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: step });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    // The same step-up covers enable (it lasts 10 minutes).
    const enable = await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) }, headers: step });
    assert.equal(enable.status, 200, JSON.stringify(enable.body));
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).totpEnabled, true);
  });

  test('enable alone (after setup) without step-up is refused, and 2FA stays off', async () => {
    const m = await staleMember('p1s-enable');
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: await reauth(m.token) });
    assert.equal(setup.status, 200);
    const enable = await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) } });
    assert.equal(enable.status, 403);
    assert.equal(enable.body.error.code, 'reauth_required');
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).totpEnabled, false);
  });

  test('a fresh full sign-in can turn 2FA on without a separate step-up', async () => {
    const m = await api.register('p1s-fresh');
    const token = await signIn(m.email);
    const setup = await api.request('POST', '/auth/2fa/setup', { token, body: {} });
    assert.equal(setup.status, 200);
    const enable = await api.request('POST', '/auth/2fa/enable', { token, body: { code: totpCode(setup.body.secret) } });
    assert.equal(enable.status, 200);
  });

  test('a step-up token is bound to its own session and account', async () => {
    const m = await staleMember('p1s-bound');
    const other = await signIn(m.email);
    const stepForOther = await reauth(other);
    const r = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: stepForOther });
    assert.equal(r.status, 403, 'another session’s step-up does not count');
    const stranger = await api.register('p1s-bound-x');
    const r2 = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: await reauth(stranger.token) });
    assert.equal(r2.status, 403, 'another account’s step-up does not count');
    const r3 = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: { 'x-reauth': 'not-a-token' } });
    assert.equal(r3.status, 403);
    // A session token is never accepted as a step-up token.
    const r4 = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {}, headers: { 'x-reauth': m.token } });
    assert.equal(r4.status, 403);
  });

  test('a wrong password at /auth/reauth gives no step-up token', async () => {
    const m = await staleMember('p1s-wrongpw');
    const r = await api.request('POST', '/auth/reauth', { token: m.token, body: { password: 'nope-nope' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.reauthToken, undefined);
  });

  test('turning 2FA on signs every other session out, closes their sockets, keeps this one, and tells the holder', async () => {
    const m = await api.register('p1s-revoke');
    const phone = await signIn(m.email);
    const tablet = await signIn(m.email);
    const here = open(m.token);
    const there = open(phone);
    assert.equal(await here.connected, 'connected');
    assert.equal(await there.connected, 'connected');
    const gone = closed(there.s);
    testOutbox.length = 0;

    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {} });
    const enable = await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) } });
    assert.equal(enable.status, 200, JSON.stringify(enable.body));

    assert.equal(await gone, 'io server disconnect');
    await settle();
    assert.ok(here.s.connected, 'this device stays connected');
    assert.equal((await api.request('GET', '/auth/session', { token: phone })).status, 401);
    assert.equal((await api.request('GET', '/auth/session', { token: tablet })).status, 401);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 200);
    const live = await prisma.session.count({ where: { userId: m.id, revokedAt: null } });
    assert.equal(live, 1);

    const notices = await noticesFor(m.id, /two-factor sign-in (is|was|turned) on/i);
    assert.equal(notices.length, 1, 'one in-app notice');
    assert.match(notices[0]!.body, /signed out/i, 'it says the other devices were signed out');
    const mail = await waitFor(() => mailsTo(m.email, /two-factor/i)[0]);
    const all = `${mail.subject}\n${mail.text}\n${mail.html}\n${notices[0]!.title}\n${notices[0]!.body}`;
    assert.ok(!all.includes(setup.body.secret), 'the secret is never sent');
    assert.ok(!/otpauth:/i.test(all), 'no authenticator link is sent');
  });

  test('turning 2FA off tells the holder (email + in-app); it still needs the password and a code', async () => {
    const m = await api.register('p1s-off');
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {} });
    await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) } });
    await forgetTotpStep(m.id);
    const wrong = await api.request('POST', '/auth/2fa/disable', { token: m.token, body: { password: 'wrong-one', code: totpCode(setup.body.secret) } });
    assert.equal(wrong.status, 400);
    testOutbox.length = 0;
    const off = await api.request('POST', '/auth/2fa/disable', { token: m.token, body: { password: PASSWORD, code: totpCode(setup.body.secret) } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal((await noticesFor(m.id, /two-factor sign-in (is|was|turned) off/i)).length, 1);
    const mail = await waitFor(() => mailsTo(m.email, /two-factor.*off/i)[0]);
    assert.ok(!mail.text.includes(setup.body.secret));
  });
});

describe('signing out devices', () => {
  test('signing out OTHER devices needs step-up; with it, they are signed out and the holder is told', async () => {
    const m = await staleMember('p1s-others');
    const laptop = await signIn(m.email);
    const refused = await api.request('POST', '/me/sessions/others/revoke', { token: m.token });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'reauth_required');
    assert.equal((await api.request('GET', '/auth/session', { token: laptop })).status, 200);

    const sock = open(laptop);
    assert.equal(await sock.connected, 'connected');
    const gone = closed(sock.s);
    testOutbox.length = 0;
    const ok = await api.request('POST', '/me/sessions/others/revoke', { token: m.token, headers: await reauth(m.token) });
    assert.equal(ok.status, 200);
    assert.equal(await gone, 'io server disconnect');
    assert.equal((await api.request('GET', '/auth/session', { token: laptop })).status, 401);
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 200, 'this device stays signed in');
    assert.equal((await noticesFor(m.id, /signed out/i)).length, 1);
    await waitFor(() => mailsTo(m.email, /signed out/i)[0]);
  });

  test('signing out ONE other device needs step-up too', async () => {
    const m = await staleMember('p1s-one');
    const laptop = await signIn(m.email);
    const refused = await api.request('POST', `/me/sessions/${sidOf(laptop)}/revoke`, { token: m.token });
    assert.equal(refused.status, 403);
    assert.equal((await api.request('GET', '/auth/session', { token: laptop })).status, 200);
    const ok = await api.request('POST', `/me/sessions/${sidOf(laptop)}/revoke`, { token: m.token, headers: await reauth(m.token) });
    assert.equal(ok.status, 200);
    assert.equal((await api.request('GET', '/auth/session', { token: laptop })).status, 401);
  });

  test('signing out THIS device stays free, even on an old session', async () => {
    const m = await staleMember('p1s-self');
    const r = await api.request('POST', `/me/sessions/${sidOf(m.token)}/revoke`, { token: m.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await api.request('GET', '/auth/session', { token: m.token })).status, 401);
    // And the ordinary sign-out route is untouched.
    const n = await staleMember('p1s-logout');
    assert.equal((await api.request('POST', '/auth/logout', { token: n.token })).status, 200);
  });

  test('a step-up never lets anyone sign out another member’s device', async () => {
    const victim = await api.register('p1s-victim');
    const attacker = await api.register('p1s-attacker');
    const r = await api.request('POST', `/me/sessions/${sidOf(victim.token)}/revoke`, { token: attacker.token, headers: await reauth(attacker.token) });
    assert.equal(r.status, 200, 'answers the same way…');
    assert.equal((await api.request('GET', '/auth/session', { token: victim.token })).status, 200, '…but the victim stays signed in');
    assert.equal((await noticesFor(victim.id, /signed out/i)).length, 0);
  });

  test('no notice when there was nothing to sign out', async () => {
    const m = await api.register('p1s-none');
    assert.equal((await api.request('POST', '/me/sessions/others/revoke', { token: m.token })).status, 200);
    assert.equal((await noticesFor(m.id, /signed out/i)).length, 0);
  });
});

describe('recovery paths still work', () => {
  test('email password reset (code) still works and signs the member in', async () => {
    const m = await api.register('p1s-reset');
    testOutbox.length = 0;
    assert.equal((await api.request('POST', '/auth/forgot-password', { body: { email: m.email } })).status, 200);
    const mail = await waitFor(() => testOutbox.find((x) => x.to === m.email));
    const code = mail.text.match(/Your code: (\d{6})/)?.[1];
    assert.ok(code);
    const r = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'BrandNew-123456' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await signIn(m.email, 'BrandNew-123456');
  });

  test('owner recovery with the server token still resets the password and 2FA', async () => {
    const email = `p1s-owner-${Date.now()}@test.local`;
    const owner = await prisma.user.create({ data: { email, name: 'P1 Owner', role: 'ADMIN', isDemo: true, passwordHash: await bcrypt.hash('OwnerPass-123', 10) } });
    try {
      const token = await signIn(email, 'OwnerPass-123');
      const setup = await api.request('POST', '/auth/2fa/setup', { token, body: {} });
      assert.equal((await api.request('POST', '/auth/2fa/enable', { token, body: { code: totpCode(setup.body.secret) } })).status, 200);
      process.env.OWNER_RECOVERY_TOKEN = 'p1-recovery-token-for-tests-123456789';
      const r = await api.request('POST', '/auth/recover-owner', { body: { token: process.env.OWNER_RECOVERY_TOKEN, email, password: 'Recovered-12345', resetTwoFactor: true } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      await signIn(email, 'Recovered-12345');
    } finally {
      delete process.env.OWNER_RECOVERY_TOKEN;
      await prisma.user.update({ where: { id: owner.id }, data: { role: 'TRAVELER', status: 'SUSPENDED' } });
    }
  });
});
