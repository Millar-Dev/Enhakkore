import type { AuthResponse, PublicUser } from '@enhakkore/shared';
import { ApiError, type RegisterInput } from '@enhakkore/api-client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api, onSessionEnded } from '../api';
import { wipeCache } from '../cache';
import { resetLanguage, syncLanguage } from '../settings/language';
import { getStore } from '../storage/store';
import { shouldRenew } from './token';
import { tokenStore } from './tokenStore';
import { disconnectRealtime } from '../realtime';
import { outbox } from '@/features/chats/outbox';
import { disablePushHere } from '../push';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface SessionValue {
  status: Status;
  user: PublicUser | null;
  /** Resolves on success; throws ApiError (e.g. two_factor_required). */
  signIn(email: string, password: string, code?: string): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  resetWithCode(email: string, code: string, password: string, totpCode?: string): Promise<void>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  setUser(user: PublicUser): void;
}

const SessionContext = createContext<SessionValue | null>(null);

/** Cached copy of the member's profile, so the app opens signed in while offline. */
const USER_KEY = 'enhakkore.user';

function readCachedUser(): PublicUser | null {
  try {
    const raw = getStore().getString(USER_KEY);
    return raw ? (JSON.parse(raw) as PublicUser) : null;
  } catch {
    return null;
  }
}

/**
 * Which session the phone is on. It moves on whenever signing out starts and whenever a member
 * signs in. Work begun for an earlier session (a launch check or a token renewal still waiting on a
 * slow network, even after its screen has gone) compares it before writing anything, so a late
 * answer can never put a signed-out member's profile, language or token back on the phone, or onto
 * the next member's session.
 */
let sessionGeneration = 0;
function beginNewSession(): void {
  sessionGeneration += 1;
}

/** Removes this member's session and saved data from the phone. The account on the server is untouched. */
async function clearLocalSession(): Promise<void> {
  beginNewSession();
  disconnectRealtime();
  outbox.clear();
  await tokenStore.set(null);
  getStore().remove(USER_KEY);
  await wipeCache();
  resetLanguage();
}

/** Gives up waiting after `ms`, so a slow or missing network never blocks signing out. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([promise, giveUp]).finally(() => clearTimeout(timer));
}

/**
 * Signs out on this phone from outside the app's screens: the crash screen,
 * where the session context may be gone. The same steps as signOut, but it
 * never waits long on the network and carries on past any step that fails.
 */
export async function signOutOnThisPhone(): Promise<void> {
  beginNewSession();
  await within(disablePushHere().catch(() => undefined), 3000);
  await within(api.auth.logout().catch(() => undefined), 3000);
  try {
    await clearLocalSession();
  } catch {
    // Storage may not have opened. Still drop the session token, which is what keeps the phone signed in.
    try {
      await tokenStore.set(null);
    } catch {
      // Nothing more can be done from here; the token expires on its own.
    }
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUserState] = useState<PublicUser | null>(null);
  const renewing = useRef(false);

  const setUser = useCallback((next: PublicUser | null) => {
    setUserState(next);
    if (next) getStore().set(USER_KEY, JSON.stringify(next));
    else getStore().remove(USER_KEY);
  }, []);

  const clearLocal = useCallback(async () => {
    await clearLocalSession();
    setUserState(null);
    setStatus('signedOut');
  }, []);

  const applyAuth = useCallback(
    async (result: AuthResponse) => {
      beginNewSession();
      await wipeCache(); // never show one member's cached screens to another
      await tokenStore.set(result.token);
      setUser(result.user);
      await syncLanguage(result.user.locale);
      setStatus('signedIn');
    },
    [setUser],
  );

  const maybeRenew = useCallback(async () => {
    const generation = sessionGeneration;
    const token = await tokenStore.get();
    if (!token || renewing.current || !shouldRenew(token)) return;
    renewing.current = true;
    try {
      const fresh = await api.auth.renew();
      // Signed out, or another member signed in, while the renewal was on its way: drop it.
      if (generation !== sessionGeneration) return;
      await tokenStore.set(fresh.token);
    } catch {
      // Not fatal: the current token keeps working until it expires.
    } finally {
      renewing.current = false;
    }
  }, []);

  const refresh = useCallback(async () => {
    const generation = sessionGeneration;
    /** True once the phone has signed out or another member has signed in since this check began. */
    const outdated = () => generation !== sessionGeneration;
    const token = await tokenStore.get();
    if (outdated()) return;
    if (!token) {
      setStatus('signedOut');
      return;
    }
    // Open straight away with the saved profile; the check below runs in the background and
    // still signs the member out if the server says the session has ended.
    const saved = readCachedUser();
    if (saved) {
      setUserState((current) => current ?? saved);
      setStatus((current) => (current === 'loading' ? 'signedIn' : current));
    }
    try {
      const session = await api.auth.session();
      if (outdated()) return;
      setUser(session.user);
      void syncLanguage(session.user.locale);
      setStatus('signedIn');
      void maybeRenew();
    } catch (error) {
      if (outdated()) return;
      if (error instanceof ApiError && error.status === 401) {
        await clearLocal();
      } else {
        // Offline or the API is waking up: stay signed in with the cached profile.
        const cached = readCachedUser();
        if (cached) {
          setUserState(cached);
          setStatus('signedIn');
        } else {
          setStatus('signedOut');
        }
      }
    }
  }, [clearLocal, maybeRenew, setUser]);

  useEffect(() => {
    void refresh();
    const stop = onSessionEnded(() => void clearLocal());
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void maybeRenew();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [refresh, clearLocal, maybeRenew]);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      user,
      signIn: async (email, password, code) => applyAuth(await api.auth.login(email, password, code)),
      register: async (input) => applyAuth(await api.auth.register(input)),
      resetWithCode: async (email, code, password, totpCode) => applyAuth(await api.auth.resetWithCode(email, code, password, totpCode)),
      signOut: async () => {
        beginNewSession();
        // Stop notifications to this phone first, while still signed in.
        await disablePushHere().catch(() => undefined);
        try {
          await api.auth.logout();
        } catch {
          // Offline: the local copy is still removed; the server session ends at expiry.
        }
        await clearLocal();
      },
      refresh,
      setUser: (next) => setUser(next),
    }),
    [status, user, applyAuth, clearLocal, refresh, setUser],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
