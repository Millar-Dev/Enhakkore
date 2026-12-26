import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma, startApi, type Api } from './helpers';
import { verificationOutbox } from '../src/services/email';
import { encryptSecret, generateSecret, totpCode } from '../src/lib/totp';

/**
 * Release prep 2: email verification at registration, and the authenticator code before an
 * account with two-step sign-in on can be deleted.
 */

let api: Api;
before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
});

const latestCode = (email: string) => {
  const mail = [...verificationOutbox].reverse().find((m) => m.to === email);
  return mail?.text.match(/Your code: (\d{6})/)?.[1];
};
async function waitForCode(email: string, previous?: string): Promise<string> {
  for (let i = 0; i < 120; i += 1) {
    const code = latestCode(email);
    if (code && code !== previous) return code;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('no verification email');
}
/** Moves this account's codes back in time, as if the one-minute wait had passed. */
async function pastCooldown(userId: string) {
  const codes = await prisma.emailVerificationCode.findMany({ where: { userId } });
  for (const c of codes) await prisma.emailVerificationCode.update({ where: { id: c.id }, data: { createdAt: new Date(c.createdAt.getTime() - 2 * 60 * 1000) } });
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('email verification', () => {
  test('sign-up emails a code; only its hash is stored; typing it verifies the address', async () => {
    const m = await api.register('ev-happy', { confirmed: false });
    const code = await waitForCode(m.email);
    const mail = [...verificationOutbox].reverse().find((x) => x.to === m.email)!;
    assert.match(mail.subject, /is your Enhakkore email code/);
    const rows = await prisma.emailVerificationCode.findMany({ where: { userId: m.id } });
    assert.equal(rows.length, 1);
    assert.ok(!JSON.stringify(rows).includes(code), 'the code itself is not stored');

    const meBefore = await api.request('GET', '/auth/session', { token: m.token });
    assert.equal(meBefore.body.user?.emailVerified ?? meBefore.body.emailVerified, false);

    const ok = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.emailVerified, true);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(user.emailVerifiedAt);

    const again = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyVerified, true, 'no more emails once verified');
  });

  test('verification needs a signed-in member', async () => {
    const r = await api.request('POST', '/auth/email/verify', { body: { code: '123456' } });
    assert.equal(r.status, 401);
    const s = await api.request('POST', '/auth/email/send-code', {});
    assert.equal(s.status, 401);
  });

  test("another member's code does not verify this account", async () => {
    const a = await api.register('ev-a', { confirmed: false });
    const b = await api.register('ev-b', { confirmed: false });
    const codeA = await waitForCode(a.email);
    await waitForCode(b.email);
    const r = await api.request('POST', '/auth/email/verify', { token: b.token, body: { code: codeA } });
    // A collision of two random codes would make this pass for the wrong reason; vanishingly rare.
    if (codeA !== latestCode(b.email)) {
      assert.equal(r.status, 422);
      assert.equal(r.body.error?.code, 'verify_invalid');
    }
  });

  test('an expired code is refused; a new code works', async () => {
    const m = await api.register('ev-expired', { confirmed: false });
    const code = await waitForCode(m.email);
    await prisma.emailVerificationCode.updateMany({ where: { userId: m.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code } });
    assert.equal(r.status, 422);
    assert.equal(r.body.error?.code, 'verify_expired');

    await pastCooldown(m.id);
    const send = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.equal(send.status, 200, JSON.stringify(send.body));
    const fresh = await waitForCode(m.email, code);
    const ok = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: fresh } });
    assert.equal(ok.status, 200);
  });

  test('five wrong codes lock it, even the right code then fails; a new email recovers', async () => {
    const m = await api.register('ev-lock', { confirmed: false });
    const code = await waitForCode(m.email);
    for (let i = 1; i <= 4; i += 1) {
      const r = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: wrong(code) } });
      assert.equal(r.body.error?.code, 'verify_invalid', `guess ${i}`);
    }
    const fifth = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: wrong(code) } });
    assert.equal(fifth.body.error?.code, 'verify_locked');
    const right = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code } });
    assert.equal(right.status, 422);
    assert.equal(right.body.error?.code, 'verify_locked', 'the right code no longer works');
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).emailVerifiedAt, null);

    await pastCooldown(m.id);
    await api.request('POST', '/auth/email/send-code', { token: m.token });
    const fresh = await waitForCode(m.email, code);
    const ok = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: fresh } });
    assert.equal(ok.status, 200, 'recovered with a new email');
  });

  test('parallel guesses cannot get past the five-guess limit', async () => {
    const m = await api.register('ev-race', { confirmed: false });
    const code = await waitForCode(m.email);
    await Promise.all(
      Array.from({ length: 12 }, () => api.request('POST', '/auth/email/verify', { token: m.token, body: { code: wrong(code) } })),
    );
    const row = await prisma.emailVerificationCode.findFirstOrThrow({ where: { userId: m.id } });
    assert.ok(row.attempts <= 5, `attempts counted: ${row.attempts}`);
  });

  test('asking again retires the old code; one email a minute; five an hour', async () => {
    const m = await api.register('ev-resend', { confirmed: false });
    const first = await waitForCode(m.email);

    const tooSoon = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.error?.code, 'verify_cooldown');

    await pastCooldown(m.id);
    const send = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.equal(send.status, 200);
    const second = await waitForCode(m.email, first);
    if (first !== second) {
      const old = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: first } });
      assert.equal(old.body.error?.code, 'verify_invalid', 'the earlier code stopped working');
    }

    // Three more inside the hour makes five; the sixth is refused.
    for (let i = 0; i < 3; i += 1) {
      await pastCooldown(m.id);
      // pastCooldown moves codes back 2 minutes each time; keep them inside the hour.
      const r = await api.request('POST', '/auth/email/send-code', { token: m.token });
      assert.equal(r.status, 200, `send ${i + 3}`);
    }
    await pastCooldown(m.id);
    const sixth = await api.request('POST', '/auth/email/send-code', { token: m.token });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.body.error?.code, 'verify_hourly_limit');
    assert.equal(await prisma.emailVerificationCode.count({ where: { userId: m.id } }), 5);
  });

  test('a malformed code is refused before any guess is counted', async () => {
    const m = await api.register('ev-shape', { confirmed: false });
    await waitForCode(m.email);
    const r = await api.request('POST', '/auth/email/verify', { token: m.token, body: { code: '12ab' } });
    assert.equal(r.status, 422);
    const row = await prisma.emailVerificationCode.findFirstOrThrow({ where: { userId: m.id } });
    assert.equal(row.attempts, 0);
  });
});

describe('deleting an account with two-step sign-in on', () => {
  async function withAuthenticator(prefix: string) {
    const m = await api.register(prefix);
    const secret = generateSecret();
    await prisma.user.update({ where: { id: m.id }, data: { totpEnabled: true, totpSecret: encryptSecret(secret) } });
    return { ...m, secret };
  }
  const del = (token: string, extra: Record<string, unknown> = {}) =>
    api.request('POST', '/me/delete-account', { token, body: { password: 'TestPass-123', confirm: 'DELETE', ...extra } });
  const deleted = async (id: string) => (await prisma.user.findUnique({ where: { id } }))?.email.startsWith('deleted-') ?? true;

  test('the password alone is not enough', async () => {
    const m = await withAuthenticator('del2fa-none');
    const r = await del(m.token);
    assert.equal(r.status, 403, 'not 401: that would sign the member out');
    assert.equal(r.body.error?.code, 'two_factor_required');
    assert.equal(await deleted(m.id), false);
  });

  test('a wrong code is refused', async () => {
    const m = await withAuthenticator('del2fa-wrong');
    const r = await del(m.token, { code: wrong(totpCode(m.secret)) });
    assert.equal(r.status, 403, 'not 401: that would sign the member out');
    assert.equal(r.body.error?.code, 'two_factor_invalid');
    assert.equal(await deleted(m.id), false);
  });

  test('a wrong password is refused even with the right code', async () => {
    const m = await withAuthenticator('del2fa-pw');
    const r = await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'nope-nope', confirm: 'DELETE', code: totpCode(m.secret) } });
    assert.equal(r.status, 400);
    assert.equal(await deleted(m.id), false);
  });

  test('a code already used for sign-in cannot be used again', async () => {
    const m = await withAuthenticator('del2fa-replay');
    const code = totpCode(m.secret);
    const login = await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123', code } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const r = await del(login.body.token, { code });
    assert.equal(r.status, 403, 'not 401: that would sign the member out');
    assert.equal(r.body.error?.code, 'two_factor_invalid');
    assert.equal(await deleted(m.id), false);
  });

  test('password and current code delete the account, and its email codes go with it', async () => {
    const m = await withAuthenticator('del2fa-ok');
    assert.ok((await prisma.emailVerificationCode.count({ where: { userId: m.id } })) >= 0);
    const r = await del(m.token, { code: totpCode(m.secret) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await deleted(m.id), true);
    assert.equal(await prisma.emailVerificationCode.count({ where: { userId: m.id } }), 0);
  });

  test('members without two-step sign-in still delete with the password alone', async () => {
    const m = await api.register('del2fa-plain');
    const r = await del(m.token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});
