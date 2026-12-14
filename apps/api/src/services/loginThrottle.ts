import { env } from '../env';

/**
 * Per-account sign-in throttle, keyed by the email address rather than the
 * network address (security check 1).
 *
 * The express-rate-limit layer on /auth/login keys unauthenticated attempts by
 * `ip|email` (see middleware/rateLimits.credentialLimiter), with an overall
 * per-address ceiling. Both are derived from `req.ip`, which comes from the
 * `X-Forwarded-For` header under `trust proxy`. An attacker who can vary the
 * source address — a botnet, a pool of rotating proxies, or a spoofed
 * `X-Forwarded-For` if the proxy hop count is ever misconfigured — resets those
 * counters and can guess one account's password (or authenticator code)
 * without limit.
 *
 * Password reset already has an address-independent per-account ceiling in the
 * database (passwordReset.RESET_REQUESTS_PER_HOUR and the per-record attempt
 * cap). This gives sign-in the same guarantee: a fixed number of failed
 * attempts per account within a rolling window, counted regardless of where the
 * requests come from. A correct sign-in clears the account's counter.
 *
 * Kept in memory on purpose: it mirrors the existing in-memory rate-limit store
 * (single API process), stays fast on the small hosting CPU, and never adds a
 * database write to the sign-in path. It is a throttle, not a permanent lock —
 * entries expire with the window — so a failed-login flood against a victim's
 * account only delays their sign-in briefly rather than locking it for good.
 */

const WINDOW_MS = 15 * 60_000;
export const LOGIN_THROTTLE_WINDOW_MS = WINDOW_MS;

/**
 * Failed sign-in attempts per account per window before further attempts are
 * refused. Tight in production; effectively off in development and tests so the
 * suite's own repeated sign-ins are untouched (tests that exercise the throttle
 * set their own limit through setLoginThrottleLimit).
 */
const DEFAULT_LIMIT = env.isProduction ? 10 : 100_000;
let limit = DEFAULT_LIMIT;

/** Guard against unbounded growth from a flood of distinct (unknown) emails. */
const MAX_KEYS = 50_000;

/** key -> timestamps (ms) of failed attempts still inside the window. */
const failures = new Map<string, number[]>();

/** Normalises an email to a stable key, the same way the limiter and lookup do. */
export function loginThrottleKey(email: string): string {
  return email.trim().toLowerCase().slice(0, 200);
}

function current(key: string, now: number): number[] {
  const kept = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (kept.length) failures.set(key, kept);
  else failures.delete(key);
  return kept;
}

/** Drops expired/empty entries when the map grows large (cheap, occasional). */
function sweep(now: number): void {
  for (const [key, list] of failures) {
    const kept = list.filter((t) => now - t < WINDOW_MS);
    if (kept.length) failures.set(key, kept);
    else failures.delete(key);
  }
}

/** True when this account has used up its sign-in budget for the window. */
export function isLoginLimited(key: string): boolean {
  return current(key, Date.now()).length >= limit;
}

/** Counts one failed attempt (wrong password, unknown account, wrong 2FA code). */
export function recordLoginFailure(key: string): void {
  const now = Date.now();
  if (failures.size >= MAX_KEYS) sweep(now);
  const list = current(key, now);
  list.push(now);
  failures.set(key, list);
}

/** Clears the counter after a successful sign-in. */
export function clearLoginFailures(key: string): void {
  failures.delete(key);
}

/** Tests only: set the per-account failure limit. */
export function setLoginThrottleLimit(value: number): void {
  limit = value;
}

/** Tests only: forget all counters and restore the default limit. */
export function resetLoginThrottle(): void {
  failures.clear();
  limit = DEFAULT_LIMIT;
}
