import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { totpCode } from '../src/lib/totp';
import { testOutbox } from '../src/services/email';
import * as throttle from '../src/services/loginThrottle';
import { prisma, startApi, waitFor, type Api } from './helpers';

/**
 * P1 / targeted account lockout. Before the fix, 10 wrong passwords for an
 * email from ONE address refused even the correct password from every other
 * address for 15 minutes, so anyone who knew the owner's email could keep the
 * owner out from a single IP, indefinitely.
 *
 * Now (services/loginThrottle.ts):
 *  - Layer 1, per account + source (IP; IPv6 grouped by /64): 10 failures in
 *    15 minutes refuse THAT source for that account.
 *  - Layer 2, per account across sources: after 10 failures, sources that are
 *    not known get 429 + Retry-After (a delay that grows 30 s, 60 s, ... up to
 *    15 min); after 100 failed or refused attempts in 15 min only known sources
 *    may try. A known source = an address (or /64) with a successful sign-in to
 *    this account in the last 30 days (LoginEvent). Known sources always pass
 *    layer 2; their failures still count in layer 1.
 *  - Unknown sources can never make more than 10 guesses per 15 minutes per
 *    account: never weaker than the old per-account limit.
 */

let api: Api;
before(async () => {
  api = await startApi();
});
after(async () => {
  throttle.resetLoginThrottle();
  await api.close();
});
afterEach(() => {
  throttle.resetLoginThrottle();
});

const PASSWORD = 'TestPass-123';
const from = (ip: string) => ({ 'x-forwarded-for': ip });
let rotation = 0;
/** A fresh address every call (documentation ranges). */
const freshIp = () => {
  rotation += 1;
  return `198.18.${Math.floor(rotation / 250) % 250}.${rotation % 250}`;
};

function login(email: string, password: string, ip: string, code?: string) {
  return api.request('POST', '/auth/login', { body: { email, password, ...(code ? { code } : {}) }, headers: from(ip) });
}

/** Signs in once from `ip` so it becomes a known source, and waits for the sign-in record. */
async function knownFrom(email: string, ip: string, code?: string) {
  const r = await login(email, PASSWORD, ip, code);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor(async () => undefined, 1).catch(() => undefined);
  for (let i = 0; i < 50; i += 1) {
    if (await prisma.loginEvent.findFirst({ where: { email, success: true, ip: { contains: ip.split('/')[0]! } } })) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no sign-in record for ${ip}`);
}

/** Production numbers (10 / 10 / 100), set explicitly: tests otherwise run with the throttle relaxed. */
function production() {
  throttle.resetLoginThrottle();
  // (Before the fix there was only the single per-account limit: the reproduction ran against that.)
  if (typeof throttle.setLoginThrottleLimits === 'function') throttle.setLoginThrottleLimits({ perSource: 10, account: 10, lockdown: 100 });
  else throttle.setLoginThrottleLimit(10);
}

describe('reproduction: one address must not lock the owner out everywhere', () => {
  test('10 failures from one IP no longer block the correct password from the owner’s usual IP', async () => {
    production();
    const owner = await api.register('p1l-repro');
    await knownFrom(owner.email, '203.0.113.10');
    for (let i = 0; i < 10; i += 1) assert.equal((await login(owner.email, `wrong-${i}`, '192.0.2.66')).status, 401);
    const r = await login(owner.email, PASSWORD, '203.0.113.10');
    assert.equal(r.status, 200, `owner from their usual address → ${r.status} ${JSON.stringify(r.body)}`);
  });
});

describe('layer 1: per account and source', () => {
  test('the attacking address stays refused, even with the right password, with Retry-After', async () => {
    production();
    const owner = await api.register('p1l-attacker');
    for (let i = 0; i < 10; i += 1) await login(owner.email, `wrong-${i}`, '192.0.2.67');
    const r = await login(owner.email, PASSWORD, '192.0.2.67');
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, 'rate_limited');
    const res = await fetch(`${api.base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...from('192.0.2.67') }, body: JSON.stringify({ email: owner.email, password: 'x' }) });
    assert.equal(res.status, 429);
    const retry = Number(res.headers.get('retry-after'));
    assert.ok(retry > 0 && retry <= 900, `Retry-After ${retry}`);
    assert.ok((await prisma.loginEvent.count({ where: { email: owner.email, reason: 'rate_limited' } })) >= 2, 'refusals are recorded');
  });

  test('failures from a known source still count: that source is refused after 10, another known source still works', async () => {
    production();
    const owner = await api.register('p1l-known-l1');
    await knownFrom(owner.email, '203.0.113.20');
    await knownFrom(owner.email, '203.0.113.21');
    for (let i = 0; i < 10; i += 1) assert.equal((await login(owner.email, `oops-${i}`, '203.0.113.20')).status, 401);
    assert.equal((await login(owner.email, PASSWORD, '203.0.113.20')).status, 429, 'layer 1 holds for a known source');
    assert.equal((await login(owner.email, PASSWORD, '203.0.113.21')).status, 200, 'another known source passes');
  });

  test('IPv6 addresses in one /64 share a budget; another /64 does not', async () => {
    throttle.resetLoginThrottle();
    throttle.setLoginThrottleLimits({ perSource: 10, account: 1000, lockdown: 100_000 });
    const owner = await api.register('p1l-v6');
    for (let i = 0; i < 5; i += 1) assert.equal((await login(owner.email, `w-${i}`, `2001:db8:1:2::${i + 1}`)).status, 401);
    for (let i = 0; i < 5; i += 1) assert.equal((await login(owner.email, `w-${i}`, `2001:db8:1:2:ffff:${i + 1}::1`)).status, 401);
    assert.equal((await login(owner.email, PASSWORD, '2001:db8:1:2:abcd::7')).status, 429, 'the whole /64 is refused');
    assert.equal((await login(owner.email, PASSWORD, '2001:db8:1:3::1')).status, 200, 'the next /64 is not');
  });

  test('IPv4-mapped IPv6 counts as the same IPv4 source', () => {
    assert.equal(throttle.sourceOf('::ffff:198.51.100.7'), throttle.sourceOf('198.51.100.7'));
    assert.equal(throttle.sourceOf('2001:db8:1:2::1'), throttle.sourceOf('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'));
    assert.notEqual(throttle.sourceOf('2001:db8:1:2::1'), throttle.sourceOf('2001:db8:1:3::1'));
    assert.equal(throttle.sourceOf(undefined), 'unknown');
  });
});

describe('layer 2: per account across sources', () => {
  test('rotating addresses: at most 10 guesses, then new addresses wait (429 + Retry-After); a known source still signs in', async () => {
    production();
    const owner = await api.register('p1l-rotate');
    await knownFrom(owner.email, '203.0.113.30');
    const statuses: number[] = [];
    for (let i = 0; i < 30; i += 1) statuses.push((await login(owner.email, `guess-${i}`, freshIp())).status);
    assert.equal(statuses.filter((s) => s === 401).length, 10, `evaluated guesses: ${statuses.join(',')}`);
    assert.ok(statuses.slice(10).every((s) => s === 429), statuses.join(','));
    // Even the right password from a brand-new address waits: rotation cannot slip it through.
    assert.equal((await login(owner.email, PASSWORD, freshIp())).status, 429);
    // The owner from their usual address is not locked out.
    assert.equal((await login(owner.email, PASSWORD, '203.0.113.30')).status, 200);
    // …and that success does not hand the attacker a fresh budget.
    assert.equal((await login(owner.email, 'guess-again', freshIp())).status, 429);
  });

  test('the delay for new sources grows 30 s → 60 s → 120 s … and is capped at 15 minutes', async () => {
    production();
    let now = Date.now();
    throttle.setLoginThrottleClock(() => now);
    try {
      const owner = await api.register('p1l-ladder');
      // A slow attack: 10 failures spread over ~14 minutes, so the 15-minute window is not what holds it.
      for (let i = 0; i < 10; i += 1) {
        assert.equal((await login(owner.email, `slow-${i}`, freshIp())).status, 401);
        now += 95_000;
      }
      now -= 95_000; // back to the moment of the 10th failure
      const retryAfter = async () => {
        const res = await fetch(`${api.base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...from(freshIp()) }, body: JSON.stringify({ email: owner.email, password: 'probe' }) });
        return { status: res.status, retry: Number(res.headers.get('retry-after')) };
      };
      let probe = await retryAfter();
      assert.equal(probe.status, 429);
      // Window: the oldest failure leaves it 15 min after it was made (45 s from now); the ladder says 30 s.
      assert.ok(probe.retry >= 30 && probe.retry <= 90, `first wait ${probe.retry}`);
      const guesses = Array.from({ length: 10 }, (_, i) => now - (9 - i) * 95_000);
      const seen: number[] = [];
      for (let step = 0; step < 8; step += 1) {
        now += probe.retry * 1000;
        const allowed = await login(owner.email, `ladder-${step}`, freshIp());
        assert.equal(allowed.status, 401, `step ${step}: after waiting, one guess is allowed (${allowed.status})`);
        guesses.push(now);
        probe = await retryAfter();
        assert.equal(probe.status, 429);
        seen.push(probe.retry);
      }
      // The wait never shrinks while the attack goes on, passes through the ladder's steps and stops at 15 minutes.
      for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i]! >= seen[i - 1]!, `waits ${seen.join(',')}`);
      for (const step of [120, 240, 480]) assert.ok(seen.includes(step), `ladder step ${step}s in ${seen.join(',')}`);
      assert.equal(seen.at(-1), 900, `capped: ${seen.join(',')}`);
      // Never weaker than the old limit: no 15-minute window holds more than 10 evaluated guesses.
      for (const start of guesses) assert.ok(guesses.filter((t) => t >= start && t < start + 15 * 60_000).length <= 10, 'at most 10 guesses in any 15 minutes');
      // Too early by a second is refused.
      now += (probe.retry - 1) * 1000;
      assert.equal((await login(owner.email, 'early', freshIp())).status, 429);
    } finally {
      throttle.setLoginThrottleClock(null);
    }
  });

  test('after 100 failed or refused attempts in 15 minutes only known sources may try', async () => {
    production();
    throttle.setLoginThrottleLimits({ perSource: 10, account: 3, lockdown: 20 });
    let now = Date.now();
    throttle.setLoginThrottleClock(() => now);
    try {
      const owner = await api.register('p1l-lockdown');
      await knownFrom(owner.email, '203.0.113.40');
      for (let i = 0; i < 3; i += 1) assert.equal((await login(owner.email, `w-${i}`, freshIp())).status, 401);
      now += 60_000; // the flood of refused attempts comes a minute later
      for (let i = 0; i < 20; i += 1) assert.equal((await login(owner.email, `w-${i}`, freshIp())).status, 429);
      // 15 minutes on: the failures have left the window and the 30-second step has passed,
      // but the flood of refused attempts has not: new sources are still refused.
      now += 14 * 60_000 + 5_000;
      const r = await login(owner.email, PASSWORD, freshIp());
      assert.equal(r.status, 429, 'lockdown: unknown sources wait even with the right password');
      assert.equal((await login(owner.email, PASSWORD, '203.0.113.40')).status, 200, 'known source signs in during the attack');
      // Once the flood has left the window too, new sources may try again.
      now += 2 * 60_000;
      assert.equal((await login(owner.email, PASSWORD, freshIp())).status, 200, 'the hold ends by itself');
    } finally {
      throttle.setLoginThrottleClock(null);
    }
  });

  test('a known source matches by /64 for IPv6', async () => {
    production();
    const owner = await api.register('p1l-v6-known');
    await knownFrom(owner.email, '2001:db8:5:6::1');
    for (let i = 0; i < 12; i += 1) await login(owner.email, `w-${i}`, freshIp());
    assert.equal((await login(owner.email, PASSWORD, '2001:db8:5:6:aaaa::99')).status, 200);
    assert.equal((await login(owner.email, PASSWORD, '2001:db8:5:7::1')).status, 429, 'a neighbouring /64 is not known');
  });

  test('wrong authenticator codes count as failures, in both layers', async () => {
    production();
    const m = await api.register('p1l-2fa');
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {} });
    assert.equal((await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) } })).status, 200);
    await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${m.id}` } });
    for (let i = 0; i < 10; i += 1) {
      const r = await login(m.email, PASSWORD, freshIp(), '000000');
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'two_factor_invalid');
    }
    assert.equal((await login(m.email, PASSWORD, freshIp(), totpCode(setup.body.secret))).status, 429, 'code guessing is throttled across sources');
    const one = await api.register('p1l-2fa-one');
    const s2 = await api.request('POST', '/auth/2fa/setup', { token: one.token, body: {} });
    await api.request('POST', '/auth/2fa/enable', { token: one.token, body: { code: totpCode(s2.body.secret) } });
    throttle.setLoginThrottleLimits({ perSource: 10, account: 1000, lockdown: 100_000 });
    for (let i = 0; i < 10; i += 1) await login(one.email, PASSWORD, '192.0.2.90', '000000');
    assert.equal((await login(one.email, PASSWORD, '192.0.2.90', totpCode(s2.body.secret))).status, 429, 'and per source');
  });

  test('a correct password + code from a known source passes layer 2 on a 2FA account', async () => {
    production();
    const m = await api.register('p1l-2fa-known');
    const setup = await api.request('POST', '/auth/2fa/setup', { token: m.token, body: {} });
    await api.request('POST', '/auth/2fa/enable', { token: m.token, body: { code: totpCode(setup.body.secret) } });
    await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${m.id}` } });
    await knownFrom(m.email, '203.0.113.50', totpCode(setup.body.secret));
    for (let i = 0; i < 15; i += 1) await login(m.email, `w-${i}`, freshIp());
    await prisma.platformSetting.deleteMany({ where: { key: `security.totp-last-step:${m.id}` } });
    assert.equal((await login(m.email, PASSWORD, '203.0.113.50')).body.error?.code, 'two_factor_required', 'password alone is not enough');
    assert.equal((await login(m.email, PASSWORD, '203.0.113.50', totpCode(setup.body.secret))).status, 200);
  });

  test('unknown emails behave exactly like real ones (no enumeration)', async () => {
    production();
    const real = await api.register('p1l-enum');
    const ghost = `p1l-ghost-${Date.now()}@test.local`;
    const pattern = async (email: string) => {
      const out: number[] = [];
      for (let i = 0; i < 13; i += 1) out.push((await login(email, `x-${i}`, freshIp())).status);
      return out.join(',');
    };
    assert.equal(await pattern(ghost), await pattern(real.email));
  });

  test('a successful sign-in from a known source does not record a sign-in that makes an attacker’s address known', async () => {
    production();
    const owner = await api.register('p1l-nokn');
    await knownFrom(owner.email, '203.0.113.60');
    for (let i = 0; i < 10; i += 1) await login(owner.email, `w-${i}`, '192.0.2.120');
    // The attacker never signed in, so their address never becomes known.
    const events = await prisma.loginEvent.count({ where: { email: owner.email, success: true, ip: { contains: '192.0.2.120' } } });
    assert.equal(events, 0);
  });
});

describe('owner notice', () => {
  test('the owner is told at most once an hour while layer 2 is active', async () => {
    production();
    let now = Date.now();
    throttle.setLoginThrottleClock(() => now);
    try {
      const owner = await api.register('p1l-notice');
      testOutbox.length = 0;
      for (let i = 0; i < 25; i += 1) await login(owner.email, `w-${i}`, freshIp());
      const notices = () => prisma.notification.count({ where: { userId: owner.id, title: { contains: 'Unusual sign-in' } } });
      await waitFor(async () => undefined, 1).catch(() => undefined);
      for (let i = 0; i < 50 && (await notices()) < 1; i += 1) await new Promise((r) => setTimeout(r, 20));
      assert.equal(await notices(), 1);
      await waitFor(() => testOutbox.find((mail) => mail.to === owner.email && /unusual sign-in/i.test(mail.subject)));
      now += 30 * 60_000;
      for (let i = 0; i < 5; i += 1) await login(owner.email, `w2-${i}`, freshIp());
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(await notices(), 1, 'not again within the hour');
      now += 31 * 60_000;
      for (let i = 0; i < 12; i += 1) await login(owner.email, `w3-${i}`, freshIp());
      for (let i = 0; i < 50 && (await notices()) < 2; i += 1) await new Promise((r) => setTimeout(r, 20));
      assert.equal(await notices(), 2, 'again after an hour while the attack goes on');
      const mail = testOutbox.find((m) => m.to === owner.email && /unusual sign-in/i.test(m.subject))!;
      assert.ok(!/198\.18\./.test(mail.text), 'no addresses in the notice');
    } finally {
      throttle.setLoginThrottleClock(null);
    }
  });

  test('no notice for an ordinary mistyped password', async () => {
    production();
    const m = await api.register('p1l-calm');
    for (let i = 0; i < 3; i += 1) await login(m.email, `typo-${i}`, '203.0.113.70');
    assert.equal((await login(m.email, PASSWORD, '203.0.113.70')).status, 200);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await prisma.notification.count({ where: { userId: m.id, title: { contains: 'Unusual sign-in' } } }), 0);
  });
});
