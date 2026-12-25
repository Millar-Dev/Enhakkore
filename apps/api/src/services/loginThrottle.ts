import net from 'node:net';
import { env } from '../env';
import { prisma } from '../lib/prisma';

/**
 * Sign-in throttle for one account, in two layers (P1 "targeted account
 * lockout"; replaces the single per-account counter from security check 1).
 *
 * The old throttle refused EVERY sign-in to an account, the correct password
 * included, after 10 failures in 15 minutes from anywhere. Ten wrong passwords
 * from one address therefore kept the real holder (the owner, say) out from
 * every other address, again and again. Now:
 *
 *  Layer 1, per account + source. A source is the client address; IPv6 is
 *  grouped by its /64 (one household or phone gets a whole /64, so single
 *  IPv6 addresses are free to rotate). 10 failures in 15 minutes refuse that
 *  source for that account, whatever it sends. Applies to every source.
 *
 *  Layer 2, per account across all sources, for sources that are NOT known:
 *   - once the account has 10 failures in the last 15 minutes, unknown sources
 *     are refused (429) until that drops below 10, exactly as before; and each
 *     further failure while the attack lasts sets a growing wait before the
 *     next unknown-source attempt: 30 s, 60 s, 120 s … capped at 15 minutes
 *     (Retry-After is the longer of the two waits);
 *   - after 100 failed or refused attempts in 15 minutes ("lockdown"), only
 *     known sources may try at all.
 *  A known source is an address (or IPv6 /64) that signed in to this account
 *  successfully in the last 30 days, read from LoginEvent (no schema change).
 *  Known sources skip layer 2, so the right password (plus the code when 2FA
 *  is on) from the owner's usual network always gets through; their failures
 *  still count in layer 1 and toward layer 2's totals.
 *
 * Never weaker than before (see the P1 notes for the arithmetic):
 *  - one source: at most 10 guesses per 15 minutes (layer 1, and layer 2 if
 *    unknown), as before;
 *  - rotating unknown sources: at most 10 evaluated guesses in ANY 15-minute
 *    window (the layer-2 count is the old per-account limit), and once the
 *    ladder reaches its cap, one guess per 15 minutes (4 an hour instead of
 *    40). A correct sign-in clears the account's count only while layer 2 is
 *    not active, so the holder signing in from a known network during an
 *    attack does not hand the attacker a fresh budget;
 *  - the extra room is only for known sources: 10 guesses per 15 minutes from
 *    each address that recently signed in to the account.
 *
 * The holder is told (email + in-app) at most once an hour while layer 2 is
 * active. Kept in memory on purpose, as before: one API process, fast on the
 * small hosting CPU, no database write on the sign-in path. The only database
 * read is the known-source lookup, and only while layer 2 is active.
 */

const MINUTE = 60_000;
const WINDOW_MS = 15 * MINUTE;
export const LOGIN_THROTTLE_WINDOW_MS = WINDOW_MS;
/** Layer-2 wait for unknown sources: 30 s, doubling, capped at 15 minutes. */
const LADDER_FIRST_MS = 30_000;
const LADDER_CAP_MS = 15 * MINUTE;
/** The ladder starts again from 30 s after this long without a failure. */
const LADDER_RESET_MS = 2 * WINDOW_MS;
/** A known source: a successful sign-in from it in this many days. */
const KNOWN_SOURCE_DAYS = 30;
/** Known-source lookups are cached briefly, so a flood costs at most one read per account a minute. */
const KNOWN_CACHE_MS = MINUTE;
/** At most one "unusual sign-in attempts" notice an hour per account. */
const NOTICE_EVERY_MS = 60 * MINUTE;

export interface LoginThrottleLimits {
  /** Layer 1: failures per account + source per window. */
  perSource: number;
  /** Layer 2: failures per account per window before unknown sources are held back. */
  account: number;
  /** Layer 2: failed or refused attempts per account per window before only known sources may try. */
  lockdown: number;
}

/**
 * Tight in production; effectively off in development and tests so the suite's
 * own repeated sign-ins are untouched (tests that exercise the throttle set
 * their own limits through setLoginThrottleLimit(s)).
 */
const DEFAULT_LIMITS: LoginThrottleLimits = env.isProduction ? { perSource: 10, account: 10, lockdown: 100 } : { perSource: 100_000, account: 100_000, lockdown: 1_000_000 };
let limits: LoginThrottleLimits = { ...DEFAULT_LIMITS };

/** Guard against unbounded growth from a flood of distinct (unknown) emails or sources. */
const MAX_KEYS = 50_000;

interface AccountState {
  /** Failures from any source, inside the window. */
  fails: number[];
  /** Failures and refusals, inside the window (lockdown signal). Capped in length. */
  pressure: number[];
  /** Ladder step (0 = off) and when the next unknown-source attempt may come. */
  level: number;
  nextAt: number;
  lastFailAt: number;
  noticedAt: number;
}

const accounts = new Map<string, AccountState>();
/** `${account}|${source}` -> failure times inside the window. */
const pairs = new Map<string, number[]>();
const knownCache = new Map<string, { at: number; sources: Set<string> }>();

let clock: () => number = () => Date.now();
const now = () => clock();

/** Normalises an email to a stable key, the same way the limiter and lookup do. */
export function loginThrottleKey(email: string): string {
  return email.trim().toLowerCase().slice(0, 200);
}

/** Expands an IPv6 address to its 8 groups (null if it is not one). */
function ipv6Groups(ip: string): string[] | null {
  if (!net.isIPv6(ip)) return null;
  let text = ip.split('%')[0]!;
  // A trailing dotted IPv4 part (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) becomes two groups.
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted[1]!.split('.').map(Number);
    text = text.slice(0, -dotted[1]!.length) + `${((a! << 8) | b!).toString(16)}:${((c! << 8) | d!).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail ? tail.split(':') : [];
  const fill = tail !== undefined ? Array(8 - left.length - right.length).fill('0') : [];
  const groups = [...left, ...fill, ...right].map((g) => parseInt(g || '0', 16).toString(16));
  return groups.length === 8 ? groups : null;
}

/**
 * The source an attempt counts against: the IPv4 address, or the IPv6 /64.
 * IPv4-mapped IPv6 (::ffff:a.b.c.d) is the IPv4 address.
 */
export function sourceOf(ip: string | null | undefined): string {
  const raw = (ip ?? '').trim();
  if (!raw) return 'unknown';
  const mapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1]!;
  if (net.isIPv4(raw)) return raw;
  const groups = ipv6Groups(raw);
  if (groups) return `${groups.slice(0, 4).join(':')}::/64`;
  return raw.slice(0, 100);
}

const kept = (list: number[], at: number) => list.filter((t) => at - t < WINDOW_MS);

function accountOf(key: string, at: number): AccountState {
  let state = accounts.get(key);
  if (!state) {
    state = { fails: [], pressure: [], level: 0, nextAt: 0, lastFailAt: 0, noticedAt: 0 };
    accounts.set(key, state);
  }
  state.fails = kept(state.fails, at);
  state.pressure = kept(state.pressure, at);
  if (state.level > 0 && at - state.lastFailAt > LADDER_RESET_MS) {
    state.level = 0;
    state.nextAt = 0;
  }
  return state;
}

function pairOf(key: string, source: string, at: number): number[] {
  const id = `${key}|${source}`;
  const list = kept(pairs.get(id) ?? [], at);
  if (list.length) pairs.set(id, list);
  else pairs.delete(id);
  return list;
}

/** Drops expired entries when the maps grow large (cheap, occasional). */
function sweep(at: number): void {
  for (const [id, list] of pairs) {
    const live = kept(list, at);
    if (live.length) pairs.set(id, live);
    else pairs.delete(id);
  }
  for (const [key, state] of accounts) {
    const idle = !kept(state.fails, at).length && !kept(state.pressure, at).length && (state.level === 0 || at - state.lastFailAt > LADDER_RESET_MS) && at - state.noticedAt > NOTICE_EVERY_MS;
    if (idle) accounts.delete(key);
  }
  for (const [key, entry] of knownCache) if (at - entry.at > KNOWN_CACHE_MS) knownCache.delete(key);
}

/** True while layer 2 holds back unknown sources for this account. */
function layerTwo(state: AccountState, at: number, pending = 0): { active: boolean; retryMs: number; lockdown: boolean } {
  const lockdown = state.pressure.length >= limits.lockdown;
  const overCount = state.fails.length + pending >= limits.account;
  const waiting = state.level > 0 && at < state.nextAt;
  if (!lockdown && !overCount && !waiting) return { active: false, retryMs: 0, lockdown: false };
  let retryMs = 0;
  // Until the count drops below the limit: when the failure that would bring it back under leaves the window.
  // Attempts still being checked count too. When the limit is reached only because of
  // those, the wait is short (they settle in moments); otherwise as before.
  if (overCount) {
    const oldest = state.fails[state.fails.length + pending - limits.account];
    retryMs = Math.max(retryMs, oldest === undefined ? 1000 : oldest + WINDOW_MS - at);
  }
  if (waiting) retryMs = Math.max(retryMs, state.nextAt - at);
  if (lockdown) retryMs = Math.max(retryMs, state.pressure[state.pressure.length - limits.lockdown]! + WINDOW_MS - at);
  return { active: true, retryMs: Math.min(Math.max(retryMs, 1000), LADDER_CAP_MS), lockdown };
}

/** Sources (IPv4 or IPv6 /64) that signed in to this account in the last 30 days. */
async function knownSources(key: string, userId: string): Promise<Set<string>> {
  const at = now();
  const cached = knownCache.get(key);
  if (cached && at - cached.at < KNOWN_CACHE_MS) return cached.sources;
  const since = new Date(Date.now() - KNOWN_SOURCE_DAYS * 24 * 60 * MINUTE);
  const rows = await prisma.loginEvent.findMany({
    where: { email: key, userId, success: true, reason: { in: ['ok', 'setup'] }, createdAt: { gte: since } },
    select: { ip: true },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  const sources = new Set(rows.map((row) => sourceOf(row.ip)).filter((source) => source !== 'unknown'));
  knownCache.set(key, { at, sources });
  return sources;
}

/**
 * Attempts that passed the gate and are still being checked (password hash, code).
 * Counted with the failures, so many guesses sent at the same moment cannot all pass
 * the gate before the first of them is recorded as a failure.
 */
const inFlight = new Map<string, number>();
const bump = (id: string, by: number) => {
  const next = (inFlight.get(id) ?? 0) + by;
  if (next > 0) inFlight.set(id, next);
  else inFlight.delete(id);
};
const flying = (id: string) => inFlight.get(id) ?? 0;

export type LoginGate =
  | { allowed: true; settle: () => void }
  | { allowed: false; layer: 1 | 2; retryAfterSeconds: number; lockdown: boolean; notify: boolean };

/**
 * Decides whether this attempt may be checked at all. Call before the password
 * hash. `userId` is the account the email belongs to (null when there is none:
 * it is then treated like any account with no known sources, so the answer is
 * the same for registered and unknown emails).
 */
export async function checkLogin(key: string, ip: string | null | undefined, userId: string | null): Promise<LoginGate> {
  const at = now();
  if (accounts.size + pairs.size >= MAX_KEYS) sweep(at);
  const source = sourceOf(ip);
  const state = accountOf(key, at);

  const pairId = `${key}|${source}`;
  const accountId = `account:${key}`;
  // Lets this attempt through and holds its place until it is settled (always, in a finally).
  const pass = (): LoginGate => {
    bump(pairId, 1);
    bump(accountId, 1);
    let settled = false;
    return { allowed: true, settle: () => { if (settled) return; settled = true; bump(pairId, -1); bump(accountId, -1); } };
  };
  const pair = pairOf(key, source, at);
  if (pair.length + flying(pairId) >= limits.perSource) {
    state.pressure.push(at);
    trimPressure(state);
    const retryMs = pair[pair.length - limits.perSource]! + WINDOW_MS - at;
    return { allowed: false, layer: 1, retryAfterSeconds: Math.ceil(Math.max(retryMs, 1000) / 1000), lockdown: false, notify: false };
  }

  const gate = layerTwo(state, at, flying(accountId));
  if (!gate.active) return pass();
  if (userId && (await knownSources(key, userId)).has(source)) return pass();

  state.pressure.push(at);
  trimPressure(state);
  return { allowed: false, layer: 2, retryAfterSeconds: Math.ceil(gate.retryMs / 1000), lockdown: gate.lockdown, notify: takeNotice(state, at) };
}

function trimPressure(state: AccountState) {
  // Only whether it reaches the lockdown limit matters: keep a little more than that.
  if (state.pressure.length > limits.lockdown + 50) state.pressure.splice(0, state.pressure.length - limits.lockdown - 50);
}

/** True at most once an hour per account while layer 2 is active. */
function takeNotice(state: AccountState, at: number): boolean {
  if (state.noticedAt && at - state.noticedAt < NOTICE_EVERY_MS) return false;
  state.noticedAt = at;
  return true;
}

/**
 * Counts one failed attempt (wrong password, unknown account, wrong 2FA code)
 * in both layers. Returns `notify: true` when this failure turned layer 2 on
 * and the holder has not been told in the last hour.
 */
export function recordLoginFailure(key: string, ip?: string | null): { notify: boolean } {
  const at = now();
  if (accounts.size + pairs.size >= MAX_KEYS) sweep(at);
  const source = sourceOf(ip);
  const state = accountOf(key, at);
  const list = pairOf(key, source, at);
  list.push(at);
  pairs.set(`${key}|${source}`, list);
  state.fails.push(at);
  state.pressure.push(at);
  trimPressure(state);
  state.lastFailAt = at;
  // The ladder: from the failure that reaches the account limit, and on every failure while it runs.
  if (state.level > 0 || state.fails.length >= limits.account) {
    state.level += 1;
    state.nextAt = at + Math.min(LADDER_FIRST_MS * 2 ** (state.level - 1), LADDER_CAP_MS);
  }
  return { notify: layerTwo(state, at).active ? takeNotice(state, at) : false };
}

/**
 * After a full, correct sign-in: clears this source's layer-1 count. The
 * account's layer-2 count is cleared only when layer 2 is not active (exactly
 * when the old throttle would have let this sign-in through), so signing in
 * from a known network during an attack does not reset the attacker's budget.
 */
export function clearLoginFailures(key: string, ip?: string | null): void {
  const at = now();
  const source = sourceOf(ip);
  pairs.delete(`${key}|${source}`);
  knownCache.delete(key);
  const state = accounts.get(key);
  if (!state) return;
  if (!layerTwo(accountOf(key, at), at).active) {
    state.fails = [];
    state.level = 0;
    state.nextAt = 0;
  }
}

/** Tests only: one limit for both layer 1 and layer 2's failure count (the old single limit). */
export function setLoginThrottleLimit(value: number): void {
  limits = { ...limits, perSource: value, account: value };
}

/** Tests only: set any of the limits. */
export function setLoginThrottleLimits(value: Partial<LoginThrottleLimits>): void {
  limits = { ...limits, ...value };
}

/** Tests only: replace the clock (null restores the real one). */
export function setLoginThrottleClock(value: (() => number) | null): void {
  clock = value ?? (() => Date.now());
}

/** Tests only: forget all counters and restore the default limits and clock. */
export function resetLoginThrottle(): void {
  accounts.clear();
  pairs.clear();
  knownCache.clear();
  inFlight.clear();
  limits = { ...DEFAULT_LIMITS };
  clock = () => Date.now();
}
