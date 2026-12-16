import type { PublicUser } from '@enhakkore/shared';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { api } from '@/core/api';
import { tokenStore } from '@/core/session/tokenStore';
import { getStore, memoryStore, setStoreForTests } from '@/core/storage/store';

/**
 * A screen that fails to draw shows the recovery screen (the ErrorBoundary
 * exported from app/_layout.tsx) instead of closing the app, and "Sign out and
 * start again" gets a phone out of a saved state that breaks on every launch.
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

// Stands in for any screen with a bug that throws while drawing: the interests
// step (where a new account lands) throws as soon as it reads its list.
jest.mock('@enhakkore/shared', () => {
  const actual = jest.requireActual('@enhakkore/shared');
  const shared = { ...actual };
  Object.defineProperty(shared, 'ONBOARDING_INTERESTS', {
    get() {
      throw new Error('A screen failed to draw');
    },
  });
  return shared;
});

jest.setTimeout(30_000);

const member: PublicUser = {
  id: 'member-new', name: 'New Member', email: 'new@example.com', role: 'TRAVELER', status: 'ACTIVE',
  avatarUrl: null, country: 'Tanzania', city: null, bio: null, createdAt: '2026-12-14T00:00:00.000Z',
  organizerId: null, phone: null, headline: null, interests: [], activityPrefs: [],
  profileVisibility: 'MEMBERS', username: 'newmember', coverImage: null, profileFields: {},
  nearbyMode: 'OFF', locale: 'en', notificationPrefs: {}, dateOfBirth: '1995-05-10',
} as PublicUser;

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined); // React reports the caught error
  setStoreForTests(memoryStore());
  jest.spyOn(api.auth, 'session').mockResolvedValue({ user: { ...member, permissions: [], organiserSections: [], adminRoleName: null, adminScope: 'ALL' } } as never);
  jest.spyOn(api.auth, 'renew').mockResolvedValue({ token: 'header.payload.signature' } as never);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** renderRouter switches Jest to fake timers, so time is moved on by hand. */
async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await jest.advanceTimersByTimeAsync(50); });
}

it('a screen that fails to draw shows the recovery screen, and signing out from it opens the sign-in screen', async () => {
  const logout = jest.spyOn(api.auth, 'logout').mockResolvedValue({ ok: true } as never);
  await tokenStore.set('header.payload.signature');
  getStore().set('enhakkore.user', JSON.stringify(member));

  await renderRouter('app', { initialUrl: '/' });
  await settle();

  expect(screen.getByText('Something went wrong')).toBeTruthy();
  expect(screen.getByText('Error: A screen failed to draw')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Sign out and start again' }));
  await settle();

  expect(logout).toHaveBeenCalledTimes(1);
  expect(await tokenStore.get()).toBeNull();
  expect(getStore().getString('enhakkore.user')).toBeUndefined();
  expect(screen.queryByText('Something went wrong')).toBeNull();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
});

it('signing out from the recovery screen still works with no connection', async () => {
  jest.spyOn(api.auth, 'logout').mockReturnValue(new Promise(() => undefined) as never); // never answers
  await tokenStore.set('header.payload.signature');
  getStore().set('enhakkore.user', JSON.stringify(member));

  await renderRouter('app', { initialUrl: '/' });
  await settle();
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out and start again' }));
  // The network is given 3 seconds at most.
  await act(async () => { await jest.advanceTimersByTimeAsync(3500); });
  await settle();

  expect(await tokenStore.get()).toBeNull();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
});
