import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { clientIpMiddleware } from '../src/lib/clientIp';
import bcrypt from 'bcryptjs';
import { after, afterEach, before, describe, mock, test } from 'node:test';
import { ACCOUNTS, type Api, prisma, startApi, waitFor } from './helpers';
import { testOutbox } from '../src/services/email';
import { totpCode } from '../src/lib/totp';
import { resetLoginThrottle, setLoginThrottleLimit } from '../src/services/loginThrottle';
import { RESET_REQUESTS_PER_HOUR } from '../src/services/passwordReset';

/**
 * Security check 1: brute-force protection on sign-in and password reset.
 *
 * The attacker model is someone who can vary their source address at will —
 * a botnet, a pool of rotating proxies, or a spoofed `X-Forwarded-For` header
 * if the proxy hop count is ever misconfigured. Every request below carries a
 * different `x-forwarded-for`, which becomes `req.ip` (see src/lib/clientIp.ts),
 * so these tests prove the limits that must NOT depend on the address.
 */

let api: Api;
before(async () => {
  api = await startApi();
});
after(async () => {
  resetLoginThrottle();
  await api.close();
});
afterEach(() => {
  resetLoginThrottle();
});

const fromIp = (i: number) => ({ 'x-forwarded-for': `203.0.113.${i % 250}` });

describe('sign-in brute force', () => {
  test('a per-account limit stops guessing even when every attempt comes from a new address', async () => {
    resetLoginThrottle();
    setLoginThrottleLimit(5);
    const m = await api.register('sec1-bf');

    // Five wrong passwords, each from a different address: all pass the address
    // limits (they rotate) and are refused only on the password itself.
    for (let i = 0; i < 5; i += 1) {
      const r = await api.request('POST', '/auth/login', {
        body: { email: m.email, password: `wrong-${i}` },
        headers: fromIp(i),
      });
      assert.equal(r.status, 401, `attempt ${i} → ${r.status}`);
    }

    // The sixth attempt, from a brand-new address, is throttled on the account.
    const sixth = await api.request('POST', '/auth/login', {
      body: { email: m.email, password: 'wrong-6' },
      headers: fromIp(99),
    });
    assert.equal(sixth.status, 429, 'account budget is exhausted regardless of IP');
    assert.equal(sixth.body?.error?.code, 'rate_limited');

    // The correct password, from yet another new address, is also held off while
    // the account is throttled — the guesser cannot slip the real one through.
    const correctWhileLocked = await api.request('POST', '/auth/login', {
      body: { email: m.email, password: 'TestPass-123' },
      headers: fromIp(123),
    });
    assert.equal(correctWhileLocked.status, 429, 'correct password is also throttled during the window');

    // A rate_limited sign-in attempt is recorded for the security centre.
    const throttled = await prisma.loginEvent.count({ where: { email: m.email, reason: 'rate_limited' } });
    assert.ok(throttled >= 2, `rate_limited events ${throttled}`);
  });

  test('a correct sign-in clears the budget, so an honest mistyper is never locked out', async () => {
    resetLoginThrottle();
    setLoginThrottleLimit(3);
    const m = await api.register('sec1-clear');

    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'nope-1' }, headers: fromIp(1) })).status, 401);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'nope-2' }, headers: fromIp(2) })).status, 401);
    // Gets it right on the third try: budget resets.
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' }, headers: fromIp(3) })).status, 200);

    // Two more wrong attempts afterwards stay under the limit (counter was cleared).
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'nope-4' }, headers: fromIp(4) })).status, 401);
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'nope-5' }, headers: fromIp(5) })).status, 401);
    // Still logs in cleanly.
    assert.equal((await api.request('POST', '/auth/login', { body: { email: m.email, password: 'TestPass-123' }, headers: fromIp(6) })).status, 200);
  });

  test('wrong authenticator codes count against the same per-account budget', async () => {
    resetLoginThrottle();
    setLoginThrottleLimit(3);
    const m = await api.register('sec1-2fa');
    // Turn on two-factor sign-in.
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token });
    assert.equal(setup.status, 200);
    const secret: string = setup.body.secret;
    assert.equal((await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(secret) } })).status, 200);

    // The password is right; only the authenticator code is wrong. Each is a guess.
    for (let i = 0; i < 3; i += 1) {
      const r = await api.request('POST', '/auth/login', {
        body: { email: m.email, password: 'TestPass-123', code: '000000' },
        headers: fromIp(i),
      });
      assert.equal(r.status, 401, `2fa guess ${i} → ${r.status}`);
      assert.equal(r.body?.error?.code, 'two_factor_invalid');
    }

    // Even the correct password + a fresh valid code is now throttled.
    const blocked = await api.request('POST', '/auth/login', {
      body: { email: m.email, password: 'TestPass-123', code: totpCode(secret) },
      headers: fromIp(50),
    });
    assert.equal(blocked.status, 429, 'authenticator brute force is throttled per account');
  });

  test('the shared demo accounts still sign in (default limit leaves normal use untouched)', async () => {
    resetLoginThrottle();
    const token = await api.login(ACCOUNTS.michael);
    assert.ok(token, 'a normal member signs in with the default (production: 10) budget intact');
  });
});

describe('client IP derivation (proxy chain)', () => {
  test('req.ip follows the proxy chain the way src/app.ts sets it up; a forged leftmost value is ignored behind a proxy', async () => {
    const app = express();
    app.set('trust proxy', 1); // same setup as src/app.ts
    app.use(clientIpMiddleware);
    app.get('/ip', (req, res) => res.json({ ip: req.ip }));
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    const ipFor = async (xff: string) =>
      ((await fetch(`http://127.0.0.1:${port}/ip`, { headers: { 'x-forwarded-for': xff } }).then((r) => r.json())) as { ip: string }).ip;
    try {
      // Here the test client connects from 127.0.0.1, so it plays the local proxy:
      // the rightmost public entry is taken, exactly as in production.
      assert.equal(await ipFor('203.0.113.4'), '203.0.113.4');
      assert.equal(await ipFor('1.2.3.4, 203.0.113.4, 10.194.182.155'), '203.0.113.4', 'a value the visitor typed in front of the real chain is never used');
      assert.equal(await ipFor('203.0.113.5'), '203.0.113.5', 'a different visitor gets a different address');
    } finally {
      server.close();
    }
  });
});

describe('password-reset abuse', () => {
  test('at most RESET_REQUESTS_PER_HOUR emails per account per hour, despite rotating IP and email case/whitespace', async () => {
    // Defensive: the ceiling is a real-time hour window, so make sure no earlier
    // test file left a faked global Date clock installed (that would move the
    // window and let extra requests through here even though production, which
    // never fakes the clock, enforces the cap). Harmless if timers aren't faked.
    try { mock.timers.reset(); } catch { /* not faked */ }
    const m = await api.register('sec1-reset-ceiling');
    testOutbox.length = 0;
    for (let i = 0; i < RESET_REQUESTS_PER_HOUR + 4; i += 1) {
      const email = i % 2 ? ` ${m.email.toUpperCase()} ` : m.email;
      await api.request('POST', '/auth/forgot-password', { body: { email }, headers: fromIp(i) });
      // Let the fire-and-forget email settle before back-dating, so the count is
      // stable, then move every token out of the 60-second resend cooldown while
      // staying inside the hour (so only the hourly ceiling can stop a request).
      await new Promise((r) => setTimeout(r, 150));
      await prisma.passwordResetToken.updateMany({ where: { userId: m.id }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    }
    await new Promise((r) => setTimeout(r, 300));
    // The server enforces the cap by refusing to create more tokens; e-mail is
    // 1:1 with a created token. "At most" is the security property.
    const sent = testOutbox.filter((mail) => mail.to === m.email).length;
    const tokens = await prisma.passwordResetToken.count({ where: { userId: m.id, codeHash: { not: null } } });
    assert.ok(tokens <= RESET_REQUESTS_PER_HOUR, `reset tokens created ${tokens} (cap ${RESET_REQUESTS_PER_HOUR})`);
    assert.ok(sent <= RESET_REQUESTS_PER_HOUR, `emails sent ${sent} (cap ${RESET_REQUESTS_PER_HOUR})`);
    assert.ok(sent >= 1, 'at least the first reset email is sent');
  });

  test('reset-code guessing is capped at 5 attempts per code, even across many addresses', async () => {
    const m = await api.register('sec1-reset-code');
    testOutbox.length = 0;
    assert.equal((await api.request('POST', '/auth/forgot-password', { body: { email: m.email } })).status, 200);
    const mail = await waitFor(() => testOutbox.find((x) => x.to === m.email));
    const code = mail.text.match(/Your code: (\d{6})/)?.[1];
    assert.ok(code, mail.text);

    // 20 wrong codes from 20 addresses; the per-record attempt cap is address-independent.
    const wrongs = Array.from({ length: 20 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'));
    const results = await Promise.all(
      wrongs.map((c, i) => api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code: c, password: 'BrandNew-123456' }, headers: fromIp(i) })),
    );
    assert.ok(results.every((r) => r.status === 422), results.map((r) => r.status).join(','));

    const rec = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: m.id, codeHash: { not: null } }, orderBy: { createdAt: 'desc' } });
    assert.ok(rec.attempts <= 5, `attempts counted ${rec.attempts}`);

    // After the cap, even the genuine code is refused: the attacker must trigger a new email.
    const right = await api.request('POST', '/auth/reset-password/code', { body: { email: m.email, code, password: 'BrandNew-123456' } });
    assert.equal(right.status, 422, `right code after lockout → ${right.status}`);

    // The password was never changed.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(await bcrypt.compare('TestPass-123', user.passwordHash), 'password unchanged');
  });
});
