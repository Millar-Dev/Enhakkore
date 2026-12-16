import type { PublicUser } from '@enhakkore/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';
import { api, client } from '@/core/api';
import { tokenStore } from '@/core/session/tokenStore';
import { getStore, memoryStore, setStoreForTests } from '@/core/storage/store';

/**
 * Which screen the app opens on for each sign-in state, using the real routes,
 * the real guards in app/_layout.tsx and the real SessionProvider. Only the
 * network and the opening animation are stubbed.
 *
 * Regression: a brand-new account (no interests yet) crashed the Android app
 * right after "Create account", and again on every launch. The tabs and the
 * sign-in screens were both closed to it, so expo-router sent it to the first
 * open route it found, the `open` link screen, which sent it to "/", which was
 * closed, and so on forever.
 */

// Offline: every request a test does not answer itself fails the way it does on a phone with no
// connection. The api client keeps the fetch it finds when it is created, so the stand-in has to be
// in place before '@/core/api' loads; jest.mock runs this factory at that moment.
const mockOffline = { calls: 0 };
jest.mock('@/core/api', () => {
  (globalThis as { fetch: unknown }).fetch = () => {
    mockOffline.calls += 1;
    return Promise.reject(new TypeError('Network request failed'));
  };
  return jest.requireActual('@/core/api');
});

jest.mock('@/ui/BrandIntro', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    BrandIntro: ({ onDone }: { onDone: () => void }) => {
      useEffect(() => onDone(), [onDone]);
      return null;
    },
  };
});

const base: PublicUser = {
  id: 'member-new', name: 'New Member', email: 'new@example.com', role: 'TRAVELER', status: 'ACTIVE',
  avatarUrl: null, country: 'Tanzania', city: null, bio: null, createdAt: '2026-12-14T00:00:00.000Z',
  organizerId: null, phone: null, headline: null, interests: [], activityPrefs: [],
  profileVisibility: 'MEMBERS', username: 'newmember', coverImage: null, profileFields: {},
  nearbyMode: 'OFF', locale: 'en', notificationPrefs: {}, dateOfBirth: '1995-05-10',
} as PublicUser;
/** Exactly what POST /auth/register returns for a new account: no interests yet. */
const fresh: PublicUser = { ...base };
/** A member who has used the app before. */
const existing: PublicUser = { ...base, id: 'member-old', username: 'oldmember', interests: ['Football', 'Hiking', 'Gaming'] };
/** GET /auth/session adds the staff fields. */
const sessionOf = (user: PublicUser) => ({ user: { ...user, permissions: [], organiserSections: [], adminRoleName: null, adminScope: 'ALL' } });

// The first test loads every route file in app/.
jest.setTimeout(30_000);

let loops = 0;
let errors: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  loops = 0;
  errors = [];
  mockOffline.calls = 0;
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const message = args.map(String).join(' ');
    errors.push(message);
    if (message.includes('Maximum update depth exceeded')) {
      loops += 1;
      // Break out of the loop so a regression fails fast instead of hanging the run.
      throw new Error('navigation loop');
    }
  });
  setStoreForTests(memoryStore());
  jest.spyOn(api.auth, 'renew').mockResolvedValue({ token: 'header.payload.signature' } as never);
  jest.spyOn(api.auth, 'usernameAvailable').mockResolvedValue({ available: true } as never);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** Opens the app the way a phone does: signed in with a saved profile, or signed out. */
async function open(user: PublicUser | null, initialUrl = '/') {
  if (user) {
    await tokenStore.set('header.payload.signature');
    getStore().set('enhakkore.user', JSON.stringify(user));
    jest.spyOn(api.auth, 'session').mockResolvedValue(sessionOf(user) as never);
  } else {
    await tokenStore.set(null);
  }
  const app = await renderRouter('app', { initialUrl });
  await settle();
  return app;
}

/** renderRouter switches Jest to fake timers, so time is moved on by hand. */
async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await jest.advanceTimersByTimeAsync(50); });
}

const crashLike = (m: string) => /Maximum update depth|The above error occurred|Uncaught|TypeError|ReferenceError/.test(m);

/** Fills in the sign-up form as a person would (name, username, email, password, country, date of birth, terms) and submits it. */
async function createAccount() {
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'New Member');
  await fireEvent.changeText(screen.getByLabelText('Username'), 'newmember');
  await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
  await fireEvent.changeText(screen.getByLabelText('New password (at least 8 characters)'), 'a-long-password');
  await fireEvent.changeText(screen.getByLabelText('Country'), 'Tanz');
  await fireEvent.press(screen.getByRole('button', { name: 'Tanzania' }));
  await fireEvent.changeText(screen.getByLabelText('Date of birth (YYYY-MM-DD)'), '1995-05-10');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
  await settle();
}

const registered = expect.objectContaining({ email: 'new@example.com', username: 'newmember', country: 'Tanzania', dateOfBirth: '1995-05-10', acceptedTerms: true });

describe('where the app opens', () => {
  it('signed out: the sign-in screen', async () => {
    const app = await open(null);
    expect(loops).toBe(0);
    expect(app.getSegments()[0]).toBe('(auth)');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    // The requests nobody answers (the app settings) really went through the offline stand-in.
    expect(mockOffline.calls).toBeGreaterThan(0);
  });

  it('a member who has used the app before: Explore', async () => {
    const app = await open(existing);
    expect(loops).toBe(0);
    expect(app.getSegments()).toContain('(tabs)');
    expect(app.getPathname()).toBe('/');
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('a brand-new account, reopened: the interests step, without a redirect loop', async () => {
    const app = await open(fresh);
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
    expect(screen.getByText('What are you into?')).toBeTruthy();
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('creating an account on the sign-up screen goes straight to the interests step', async () => {
    const register = jest.spyOn(api.auth, 'register').mockResolvedValue({ token: 'header.payload.signature', user: fresh, organizer: null } as never);
    // As on the phone: signed out, then "Create account" on the sign-in screen.
    const app = await open(null);
    await fireEvent.press(screen.getByRole('link', { name: 'Create account' }));
    await settle();
    expect(app.getPathname()).toBe('/sign-up');

    await createAccount();

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(registered);
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
    expect(screen.getByText('What are you into?')).toBeTruthy();
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('the reported steps: sign out of an account, create a new one, then the interests step', async () => {
    jest.spyOn(api.auth, 'logout').mockResolvedValue({ ok: true } as never);
    const register = jest.spyOn(api.auth, 'register').mockResolvedValue({ token: 'header.payload.signature', user: fresh, organizer: null } as never);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const app = await open(existing);

    // 1-2. Sign out of the existing account: My Account, Sign out, confirm.
    await fireEvent.press(screen.getByTestId('account-button'));
    await settle();
    expect(app.getPathname()).toBe('/me');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    const confirm = (alert.mock.calls[0]?.[2] ?? []).find((button) => button.style === 'destructive');
    await act(async () => { confirm?.onPress?.(); });
    await settle();
    expect(app.getSegments()[0]).toBe('(auth)');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();

    // 3-5. Registration, then "Create account".
    await fireEvent.press(screen.getByRole('link', { name: 'Create account' }));
    await settle();
    expect(app.getPathname()).toBe('/sign-up');
    await createAccount();

    // 6. No crash: the interests step, and the app is not stuck redirecting.
    expect(register).toHaveBeenCalledWith(registered);
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
    expect(screen.getByText('What are you into?')).toBeTruthy();
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('signing in to an older account that never chose interests: the interests step, not a crash', async () => {
    // e.g. registered on the website and skipped the interests step there.
    const older = { ...fresh, id: 'member-web', username: 'webmember', email: 'web@example.com' };
    const login = jest.spyOn(api.auth, 'login').mockResolvedValue({ token: 'header.payload.signature', user: older, organizer: null } as never);
    const app = await open(null);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'web@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'a-long-password');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    await settle();

    expect(login).toHaveBeenCalledWith('web@example.com', 'a-long-password', undefined);
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
    expect(screen.getByText('What are you into?')).toBeTruthy();
  });

  it('skipping the interests step then opens Explore', async () => {
    const app = await open(fresh);
    expect(app.getPathname()).toBe('/onboarding');
    await fireEvent.press(screen.getByRole('button', { name: 'Skip for now' }));
    await settle();
    expect(loops).toBe(0);
    expect(app.getSegments()).toContain('(tabs)');
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('a member who removes every interest in Edit profile goes to the interests step instead of crashing', async () => {
    // The other way an account ends up with no interests. Before the fix this looped like a new account.
    const tags = ['Chess club', 'Birdwatching', 'Pottery'];
    const hobbyist: PublicUser = { ...existing, interests: tags };
    const app = await open(hobbyist);
    const patch = jest.spyOn(client, 'patch').mockImplementation(async (_path: string, body: unknown) => ({ ...hobbyist, ...(body as object) }) as never);
    await act(async () => {
      router.push('/account/profile');
    });
    await settle();
    for (const tag of tags) await fireEvent.press(screen.getByRole('button', { name: tag }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await settle();
    expect(patch).toHaveBeenCalledWith('/me', expect.objectContaining({ interests: [] }));
    expect(loops).toBe(0);
    expect(app.getSegments()[0]).toBe('onboarding');
    expect(errors.filter(crashLike)).toEqual([]);
  });

  it('a link into a members-only page before the interests step: the interests step', async () => {
    const app = await open(fresh, '/account/settings');
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
  });

  it('the link screen with no address does not bounce a new account around', async () => {
    const app = await open(fresh, '/open');
    expect(loops).toBe(0);
    expect(app.getPathname()).toBe('/onboarding');
  });
});
