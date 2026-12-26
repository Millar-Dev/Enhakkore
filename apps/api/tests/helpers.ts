import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { testOutbox } from '../src/services/email';

export { prisma };

/**
 * The staff invitation link emailed to `email` (POST /cc/people/staff emails
 * it and no longer returns it). Reads the newest invitation in the test outbox.
 */
export function invitationLinkFor(email: string): string {
  const mail = [...testOutbox].reverse().find((item) => item.to === email && /invited to the Enhakkore team/.test(item.subject));
  const link = mail?.text.match(/https?:\/\/\S*reset-password\?token=\S+/)?.[0];
  if (!link) throw new Error(`no invitation email for ${email}`);
  return link;
}

/**
 * Repair 4 Part C (S-9): finance, donations, payment settings, settings, staff and security wait
 * until the account has two-step sign-in on. Tests run in the post-release state, where the owner
 * and team have switched it on: a team account that signs in here is marked as having it on, with
 * this marker in place of a real authenticator secret (it is never a valid encrypted secret). Around
 * the requests that ask for a code (sign-in, re-authentication, password changes and resets by code,
 * the two-step pages, owner recovery, team two-step reset) the marker is lifted for the accounts concerned,
 * so those requests behave exactly as before. Accounts a test gives a real secret are never touched,
 * and tests about the hold itself clear the marker on purpose.
 */
export const TEST_2FA_MARK = 'test-fixture-two-step-on';
const ASKS_FOR_CODE = /^\/auth\/|\/two-factor\/reset$|^\/me\/delete-account$/;
const STAFF_ROLES = ['ADMIN', 'STAFF'] as const;

async function markedAccounts(path: string, body: unknown, token: string | null | undefined): Promise<string[]> {
  const ids: string[] = [];
  const email = typeof (body as { email?: unknown } | undefined)?.email === 'string' ? String((body as { email: string }).email).trim().toLowerCase() : null;
  if (email) {
    const user = await prisma.user.findFirst({ where: { email }, select: { id: true } });
    if (user) ids.push(user.id);
  }
  const target = path.match(/\/people\/([^/]+)\/two-factor\/reset$/)?.[1];
  // A team two-step reset checks only the person being reset: the owner doing it keeps theirs.
  if (token && !target) {
    try {
      const sid = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()).sid as string | undefined;
      const session = sid ? await prisma.session.findUnique({ where: { id: sid }, select: { userId: true } }) : null;
      if (session) ids.push(session.userId);
    } catch {
      // Not a session token (tests send broken ones on purpose).
    }
  }
  if (target) ids.push(target);
  return ids;
}

/** Password shared by every demonstration account in the seed. *//** Password shared by every demonstration account in the seed. */
export const DEMO_PASSWORD = 'Enhakkore2026!';

export const ACCOUNTS = {
  admin: 'admin@enhakkore.com',
  organizer: 'trips@tanzuexpeditions.demo', // verified, runs Mikumi Adventure
  otherOrganizer: 'hello@serengeticollective.demo',
  pendingOrganizer: 'team@baharinomad.demo', // owns the draft Tanga trip
  michael: 'michael@traveller.demo', // member of the Mikumi trip group
  grace: 'grace@traveller.demo', // not in the Mikumi group
};

export interface Api {
  base: string;
  request<T = any>(
    method: string,
    path: string,
    options?: { body?: unknown; token?: string | null; headers?: Record<string, string> },
  ): Promise<{ status: number; body: T }>;
  login(email: string, password?: string): Promise<string>;
  /**
   * A new member account. Its email counts as confirmed (as if the member typed the code), because most tests
   * are not about confirmation; pass `{ confirmed: false }` for a fresh, unconfirmed sign-up.
   */
  register(prefix: string, options?: { confirmed?: boolean }): Promise<{ token: string; email: string; id: string }>;
  /** Accepts a staff invitation link: sets the password and returns it. */
  acceptInvite(link: string): Promise<string>;
  close(): Promise<void>;
}

/**
 * Starts the real Express app on a random local port. Tests talk to it over
 * HTTP, exactly as the website does, so routing, middleware, validation and
 * permissions are all exercised — not just the functions underneath.
 */
export async function startApi(): Promise<Api> {
  const server = http.createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api`;
  const tokens = new Map<string, string>();
  let counter = 0;
  let signUps: Promise<unknown> = Promise.resolve();

  async function request<T = any>(
    method: string,
    path: string,
    { body, token, headers }: { body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
  ) {
    const lifted = ASKS_FOR_CODE.test(path.split('?')[0]!) ? await markedAccounts(path, body, token) : [];
    if (lifted.length) await prisma.user.updateMany({ where: { id: { in: lifted }, totpSecret: TEST_2FA_MARK }, data: { totpEnabled: false } });
    try {
      const result = await send<T>(method, path, { body, token, headers });
      // Owner decision 2B: money, hosting and voting need a confirmed email. A test that signs up through
      // the API is not about that (the confirmation tests use api.register(…, { confirmed: false })), so
      // the new account is confirmed here, as if its code had been typed.
      const created = (result.body as { user?: { id?: string } } | null)?.user?.id;
      if (method === 'POST' && path.split('?')[0] === '/auth/register' && result.status === 201 && created) {
        await prisma.user.update({ where: { id: created }, data: { emailVerifiedAt: new Date() } });
      }
      return result;
    } finally {
      if (lifted.length) {
        // Still marked (nothing reset or replaced it): on again.
        await prisma.user.updateMany({ where: { id: { in: lifted }, totpSecret: TEST_2FA_MARK }, data: { totpEnabled: true } });
      }
      if (method === 'POST' && /^\/auth\/(login|reset-password)/.test(path) && lifted.length) {
        // A team account signing in (or in through a reset) for the first time here: it has two-step sign-in on, as after release.
        await prisma.user.updateMany({ where: { id: { in: lifted }, role: { in: [...STAFF_ROLES] }, totpEnabled: false, totpSecret: null }, data: { totpEnabled: true, totpSecret: TEST_2FA_MARK } });
      }
    }
  }

  async function send<T = any>(
    method: string,
    path: string,
    { body, token, headers }: { body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
  }

  return {
    base,
    request,
    async login(email, password = DEMO_PASSWORD) {
      const key = `${email}:${password}`;
      const cached = tokens.get(key);
      if (cached) return cached;
      const result = await request<{ token: string }>('POST', '/auth/login', { body: { email, password } });
      if (result.status !== 200) throw new Error(`login failed for ${email}: ${result.status}`);
      tokens.set(key, result.body.token);
      return result.body.token;
    },
    async acceptInvite(link) {
      const token = decodeURIComponent(new URL(link).searchParams.get('token') ?? '');
      const password = `Staff-${Math.random().toString(36).slice(2, 10)}-9`;
      const result = await request('POST', '/auth/reset-password', { body: { token, password } });
      if (result.status !== 200) throw new Error(`invite failed: ${result.status} ${JSON.stringify(result.body)}`);
      // The invitation came by email, so the tests treat the address as confirmed (the product does not
      // assume this; see the owner decision on invitations in the handover).
      const invited = (result.body as { user?: { id?: string } } | null)?.user?.id;
      if (invited) await prisma.user.update({ where: { id: invited }, data: { emailVerifiedAt: new Date() } });
      return password;
    },
    register(prefix, options) {
      // Sign-ups run one after another, even when a test starts several at once. No test is about
      // simultaneous sign-ups; they only set up a race elsewhere (seats, places, votes). On SQLite,
      // which takes one writer at a time, several at once could be answered 503 "busy, try again"
      // and fail the setup before the race under test began (seen once in nine full runs).
      const run = signUps.then(() => signUp(prefix, options));
      signUps = run.catch(() => undefined);
      return run;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };

  async function signUp(prefix: string, { confirmed = true }: { confirmed?: boolean } = {}) {
    counter += 1;
    const email = `${prefix}-${Date.now()}-${counter}@test.local`;
    // `send`, not `request`: whether the account is confirmed is this option's decision.
    const result = await send<{ token: string; user: { id: string } }>('POST', '/auth/register', {
      body: { name: `Test ${prefix}`, email, password: 'TestPass-123', accountType: 'TRAVELER', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10' },
    });
    if (result.status !== 201) throw new Error(`register failed: ${result.status} ${JSON.stringify(result.body)}`);
    if (confirmed) await prisma.user.update({ where: { id: result.body.user.id }, data: { emailVerifiedAt: new Date() } });
    return { token: result.body.token, email, id: result.body.user.id };
  }
}

/** An upcoming, bookable departure of a published trip, with seats to spare. */
export async function openDeparture(slug: string, minSeats = 2) {
  const departure = await prisma.tripDate.findFirst({
    where: {
      trip: { slug, status: 'PUBLISHED' },
      startDate: { gt: new Date() },
      status: { in: ['OPEN', 'ALMOST_FULL'] },
    },
    orderBy: { startDate: 'asc' },
    include: { trip: true },
  });
  if (!departure) throw new Error(`no open departure for ${slug}`);
  // Make room if earlier tests filled it.
  if (departure.capacity - departure.seatsBooked < minSeats) {
    await prisma.tripDate.update({
      where: { id: departure.id },
      data: { seatsBooked: departure.capacity - minSeats, status: 'OPEN' },
    });
  }
  return prisma.tripDate.findUniqueOrThrow({ where: { id: departure.id }, include: { trip: true } });
}

export async function waitFor<T>(check: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value !== undefined) return value;
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** What the refund form sends for a cash refund that leaves the booking open, with the booking as it is now. `amount` in major units. */
export async function refundForm(bookingId: string, over: Record<string, unknown> = {}) {
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  return { currency: booking.currency, method: 'CASH', note: 'Handed over at the office, signed for by the traveller', reason: 'Asked for in the test', cancel: false, version: booking.updatedAt.toISOString(), ...over };
}
