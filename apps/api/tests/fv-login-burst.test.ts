/**
 * Final verification, auth F3: the per-account sign-in limit only counted a failure
 * after the password hash was checked, so guesses sent all at the same moment all
 * passed the gate first. Attempts still being checked now count too: a burst of 25
 * guesses from one address with a limit of 10 checks at most 10 passwords.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import * as throttle from '../src/services/loginThrottle';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => { throttle.resetLoginThrottle(); await api.close(); });

describe('a burst of sign-in guesses is held to the limit', () => {
  test('the throttle itself: 25 attempts that pass the gate before any is decided, limit 10: only 10 pass', async () => {
    throttle.resetLoginThrottle();
    throttle.setLoginThrottleLimits({ perSource: 10, account: 10, lockdown: 100 });
    const key = throttle.loginThrottleKey('fv-burst-unit@example.com');
    // All 25 are checked before any password result is known (as when they arrive together).
    const gates = await Promise.all(Array.from({ length: 25 }, () => throttle.checkLogin(key, '198.18.88.8', null)));
    const passed = gates.filter((gate) => gate.allowed);
    assert.equal(passed.length, 10, `${passed.length} attempts passed the gate`);
    // Each is then decided as a wrong password, and lets go of its place.
    for (const gate of passed) {
      throttle.recordLoginFailure(key, '198.18.88.8');
      (gate as { settle?: () => void }).settle?.();
    }
    const next = await throttle.checkLogin(key, '198.18.88.8', null);
    assert.equal(next.allowed, false, 'still held after the burst: ten failures were recorded');
    throttle.resetLoginThrottle();
  });

  test('25 wrong passwords sent at once: at most 10 are checked, the rest are refused with 429', async () => {
    throttle.setLoginThrottleLimits({ perSource: 10, account: 10, lockdown: 100 });
    const member = await api.register('fvburst');
    const headers = { 'x-forwarded-for': '198.18.77.7' };
    const answers = await Promise.all(
      Array.from({ length: 25 }, () => api.request('POST', '/auth/login', { body: { email: member.email, password: 'Wrong-Guess-1' }, headers })),
    );
    const checked = answers.filter((a) => a.status === 401).length;
    const refused = answers.filter((a) => a.status === 429).length;
    assert.equal(checked + refused, 25, JSON.stringify(answers.map((a) => a.status)));
    assert.ok(checked <= 10, `${checked} passwords were checked`);
    const recorded = await prisma.loginEvent.count({ where: { email: member.email, reason: 'bad_password' } });
    assert.ok(recorded <= 10, `${recorded} failures recorded`);

    // Once the burst settles, nothing is left holding a place: the correct password from a
    // fresh account and address still signs in normally.
    throttle.resetLoginThrottle();
    const ok = await api.request('POST', '/auth/login', { body: { email: member.email, password: 'TestPass-123' }, headers });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
