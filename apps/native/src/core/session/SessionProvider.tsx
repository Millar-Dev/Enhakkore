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
    disconnectRealtime();
    outbox.clear();
    await tokenStore.set(null);
    setUser(null);
    await wipeCache();
    resetLanguage();
    setStatus('signedOut');
  }, [setUser]);

  const applyAuth = useCallback(
    async (result: AuthResponse) => {
      await wipeCache(); // never show one member's cached screens to another
      await tokenStore.set(result.token);
      setUser(result.user);
      await syncLanguage(result.user.locale);
      setStatus('signedIn');
    },
    [setUser],
  );

  const maybeRenew = useCallback(async () => {
    const token = await tokenStore.get();
    if (!token || renewing.current || !shouldRenew(token)) return;
    renewing.current = true;
    try {
      const fresh = await api.auth.renew();
      await tokenStore.set(fresh.token);
    } catch {
      // Not fatal: the current token keeps working until it expires.
    } finally {
      renewing.current = false;
    }
  }, []);

  const refresh = useCallback(async () => {
    const token = await tokenStore.get();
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
      setUser(session.user);
      void syncLanguage(session.user.locale);
      setStatus('signedIn');
      void maybeRenew();
    } catch (error) {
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
