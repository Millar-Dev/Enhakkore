import { ApiError } from '@enhakkore/api-client';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { api } from '@/core/api';
import * as push from '@/core/push';
import { SessionProvider, signOutOnThisPhone, useSession } from '@/core/session/SessionProvider';
import { tokenStore } from '@/core/session/tokenStore';
import { savedLanguage } from '@/core/settings/language';
import { memoryStore, setStoreForTests, getStore } from '@/core/storage/store';

function Status() {
  const { status, user } = useSession();
  return <Text testID="status">{`${status}:${user?.name ?? '-'}`}</Text>;
}

const savedUser = { id: 'u1', name: 'Saved Member', email: 'm@example.com', locale: 'en' };

beforeEach(async () => {
  setStoreForTests(memoryStore());
  await tokenStore.set('header.payload.signature');
});
afterEach(() => jest.restoreAllMocks());

describe('Opening the app', () => {
  test('a signed-in member sees the app at once, without waiting for the server', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockReturnValue(new Promise(() => undefined)); // the server never answers
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Saved Member'));
  });

  test('the background check still signs the member out when the session has ended', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockRejectedValue(new ApiError(401, 'unauthorized', 'Session ended'));
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedOut:-'));
  });

  test('the fresh profile from the server replaces the saved one', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockResolvedValue({ user: { ...savedUser, name: 'Fresh Member' } } as never);
    await render(<SessionProvider><Status /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Fresh Member'));
  });

  test('no saved profile: waits for the server as before', async () => {
    jest.spyOn(api.auth, 'session').mockReturnValue(new Promise(() => undefined));
    await render(<SessionProvider><Status /></SessionProvider>);
    expect(screen.getByTestId('status')).toHaveTextContent('loading:-');
  });
});

/** A promise the test answers by hand, to stand in for a slow network. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise and timer callback run. */
async function settle() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

/** A token that expires in ten days, so the app renews it after the launch check. */
function tokenExpiringSoon() {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 10 * 86_400 })).toString('base64url');
  return `header.${payload}.signature`;
}

let session: ReturnType<typeof useSession>;
function Probe() {
  session = useSession();
  return <Text testID="status">{`${session.status}:${session.user?.name ?? '-'}`}</Text>;
}

/**
 * Regression (review of the crash fix): work begun for one session, a launch check or a token
 * renewal still waiting on a slow network, answered after the phone had signed out or another
 * member had signed in, and wrote the old member's profile, language or token back.
 */
describe('Late answers from an earlier session', () => {
  const swahiliMember = { ...savedUser, name: 'Swahili Member', locale: 'sw' };

  beforeEach(() => {
    jest.spyOn(push, 'disablePushHere').mockResolvedValue(undefined);
    jest.spyOn(api.auth, 'logout').mockResolvedValue({ ok: true } as never);
  });

  test('"Sign out and start again" stays signed out when the launch check answers late', async () => {
    getStore().set('enhakkore.user', JSON.stringify(swahiliMember));
    const check = deferred<never>();
    jest.spyOn(api.auth, 'session').mockReturnValue(check.promise);
    const view = await render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Swahili Member'));

    // The recovery screen replaces the whole app, so the provider is gone while its check still waits.
    await view.unmount();
    await signOutOnThisPhone();
    expect(await tokenStore.get()).toBeNull();
    expect(getStore().getString('enhakkore.user')).toBeUndefined();
    expect(savedLanguage()).toBe('en');

    check.resolve({ user: swahiliMember } as never);
    await settle();
    expect(getStore().getString('enhakkore.user')).toBeUndefined();
    expect(savedLanguage()).toBe('en');
    expect(await tokenStore.get()).toBeNull();
  });

  test('a token renewal that answers after signing out does not sign the phone back in', async () => {
    await tokenStore.set(tokenExpiringSoon());
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    jest.spyOn(api.auth, 'session').mockResolvedValue({ user: savedUser } as never);
    const renewal = deferred<never>();
    const renew = jest.spyOn(api.auth, 'renew').mockReturnValue(renewal.promise);
    const view = await render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(renew).toHaveBeenCalled());

    await view.unmount();
    await signOutOnThisPhone();
    renewal.resolve({ token: 'fresh.renewed.token' } as never);
    await settle();
    expect(await tokenStore.get()).toBeNull();
  });

  test('the next member to sign in keeps their own profile and language when the old check answers', async () => {
    getStore().set('enhakkore.user', JSON.stringify(swahiliMember));
    const check = deferred<never>();
    jest.spyOn(api.auth, 'session').mockReturnValue(check.promise);
    const next = { ...savedUser, id: 'u2', name: 'Next Member', email: 'next@example.com', locale: 'en' };
    jest.spyOn(api.auth, 'login').mockResolvedValue({ token: 'next.member.token', user: next } as never);
    await render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Swahili Member'));

    await act(async () => {
      await session.signOut();
    });
    await act(async () => {
      await session.signIn('next@example.com', 'a-long-password');
    });
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Next Member');

    check.resolve({ user: swahiliMember } as never);
    await settle();
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Next Member');
    expect(JSON.parse(getStore().getString('enhakkore.user') ?? '{}').name).toBe('Next Member');
    expect(savedLanguage()).toBe('en');
    expect(await tokenStore.get()).toBe('next.member.token');
  });

  test('a late "session ended" for the old member does not sign the next member out', async () => {
    getStore().set('enhakkore.user', JSON.stringify(savedUser));
    const check = deferred<never>();
    jest.spyOn(api.auth, 'session').mockReturnValue(check.promise);
    const next = { ...savedUser, id: 'u2', name: 'Next Member', email: 'next@example.com' };
    jest.spyOn(api.auth, 'login').mockResolvedValue({ token: 'next.member.token', user: next } as never);
    await render(<SessionProvider><Probe /></SessionProvider>);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Saved Member'));

    await act(async () => {
      await session.signOut();
    });
    await act(async () => {
      await session.signIn('next@example.com', 'a-long-password');
    });

    check.reject(new ApiError(401, 'unauthorized', 'Session ended'));
    await settle();
    expect(screen.getByTestId('status')).toHaveTextContent('signedIn:Next Member');
    expect(await tokenStore.get()).toBe('next.member.token');
  });
});
