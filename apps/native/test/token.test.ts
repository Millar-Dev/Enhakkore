import { RENEW_WHEN_LEFT_MS, shouldRenew, tokenExpiry } from '@/core/session/token';

const b64url = (s: string) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fakeToken = (exp: number) => `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify({ sub: 'u1', exp }))}.sig`;

describe('session token', () => {
  const now = Date.UTC(2026, 11, 9);
  it('reads the expiry', () => {
    const exp = Math.floor(now / 1000) + 3600;
    expect(tokenExpiry(fakeToken(exp))).toBe(exp * 1000);
    expect(tokenExpiry('not-a-token')).toBeNull();
  });
  it('renews only within the last 30 days', () => {
    const far = Math.floor((now + RENEW_WHEN_LEFT_MS + 86_400_000) / 1000);
    const near = Math.floor((now + RENEW_WHEN_LEFT_MS - 86_400_000) / 1000);
    expect(shouldRenew(fakeToken(far), now)).toBe(false);
    expect(shouldRenew(fakeToken(near), now)).toBe(true);
  });
});
