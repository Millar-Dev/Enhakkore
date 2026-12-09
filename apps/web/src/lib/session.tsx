'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AuthResponse, OrganizerSummary, PublicUser, Role } from '@enhakkore/shared';
import { ApiError, api, getToken, setToken } from './api';
import { isNativeApp, nativeSignOut } from './native';

/**
 * Client-side session.
 *
 * The token lives in localStorage and is verified against `/auth/session` on
 * every mount, so a revoked or suspended account loses access on the next page
 * load rather than when its token happens to expire. Roles here drive what the
 * interface *offers*; the API independently decides what it *permits*.
 */

interface SessionState {
  user: PublicUser | null;
  organizer: OrganizerSummary | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  signIn(email: string, password: string, code?: string, remember?: boolean): Promise<PublicUser>;
  register(input: RegisterInput): Promise<PublicUser>;
  signOut(): void;
  refresh(): Promise<void>;
  updateUser(user: PublicUser): void;
  /** Adopt a session the API has already issued, e.g. after a password reset. */
  applyAuth(result: AuthResponse): void;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  accountType: 'TRAVELER' | 'ORGANIZER';
  companyName?: string;
  country?: string;
  city?: string;
  /** Public handle shown instead of a phone number or email. */
  username?: string;
  phone?: string;
  /** The member accepted the current terms (required). */
  acceptedTerms?: boolean;
  /** YYYY-MM-DD — required; used only for age protections and never shown to others. */
  dateOfBirth?: string;
}

const SessionContext = createContext<SessionState | null>(null);
/** The signed-in member's own details, kept on their device so pages open without waiting for the API. */
const USER_CACHE_KEY = 'enhakkore.session-user';
/** A short fingerprint of the sign-in token (not the token itself), to match the saved details to it. */
const tokenKey = (token: string | null) => {
  if (!token) return '';
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
  return `${token.length}:${h}`;
};

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [organizer, setOrganizer] = useState<OrganizerSummary | null>(null);
  const [status, setStatus] = useState<SessionState['status']>('loading');

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setOrganizer(null);
      setStatus('anonymous');
      return;
    }
    // The API may be waking up (a sleeping server can take up to a minute) or
    // briefly unreachable. Only a definite "not signed in" (401) discards the
    // token; anything else is retried, so a slow start never signs people out.
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const result = await api.get<{ user: PublicUser; organizer: OrganizerSummary | null }>('/auth/session');
        setUser(result.user);
        setOrganizer(result.organizer);
        setStatus('authenticated');
        return;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          setToken(null);
          setUser(null);
          setOrganizer(null);
          setStatus('anonymous');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 1500 * (attempt + 1))));
      }
    }
    // Still unreachable after about a minute: keep the token and, if we have
    // the member's details on this device, keep showing them; the API calls
    // themselves report if something cannot be done.
    try {
      if (window.localStorage.getItem(USER_CACHE_KEY)) return;
    } catch {
      /* storage unavailable */
    }
    setUser(null);
    setOrganizer(null);
    setStatus('anonymous');
  }, []);

  // Open straight away: with a token and the member's last known details on
  // this device, pages and forms show at once while the API confirms the
  // session in the background (a sleeping API can take up to a minute).
  // A definite "not signed in" from the API still signs them out.
  useEffect(() => {
    if (getToken()) {
      try {
        const cached = JSON.parse(window.localStorage.getItem(USER_CACHE_KEY) ?? 'null') as { user: PublicUser; organizer: OrganizerSummary | null; key?: string } | null;
        // Only the details saved with this same sign-in (another account's never show).
        if (cached?.user && cached.key === tokenKey(getToken())) {
          setUser(cached.user);
          setOrganizer(cached.organizer ?? null);
          setStatus('authenticated');
        }
      } catch {
        /* no usable copy: wait for the API as before */
      }
    }
    void refresh();
  }, [refresh]);

  useEffect(() => {
    try {
      if (status === 'authenticated' && user) window.localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ user, organizer, key: tokenKey(getToken()) }));
      else if (status === 'anonymous') window.localStorage.removeItem(USER_CACHE_KEY);
    } catch {
      /* storage unavailable: nothing to remember */
    }
  }, [user, organizer, status]);

  const signIn = useCallback(async (email: string, password: string, code?: string, remember = true) => {
    const result = await api.post<AuthResponse>('/auth/login', { email, password, remember, ...(code ? { code } : {}) }, { token: null });
    setToken(result.token, { remember });
    setUser(result.user);
    setOrganizer(result.organizer);
    setStatus('authenticated');
    return result.user;
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const result = await api.post<AuthResponse>('/auth/register', input, { token: null });
    setToken(result.token);
    setUser(result.user);
    setOrganizer(result.organizer);
    setStatus('authenticated');
    return result.user;
  }, []);

  const applyAuth = useCallback((result: AuthResponse) => {
    setToken(result.token);
    setUser(result.user);
    setOrganizer(result.organizer);
    setStatus('authenticated');
  }, []);

  const signOut = useCallback(() => {
    const clear = () => {
      setToken(null);
      setUser(null);
      setOrganizer(null);
      setStatus('anonymous');
    };
    // End the session on the server too, so the token stops working everywhere.
    const endSession = () => { if (getToken()) void api.post('/auth/logout').catch(() => undefined); };
    if (isNativeApp()) {
      // In the phone app: first stop notifications to this phone and Nearby in the background.
      void nativeSignOut().catch(() => undefined).finally(() => { endSession(); clear(); });
      return;
    }
    endSession();
    clear();
  }, []);

  const value = useMemo<SessionState>(
    () => ({ user, organizer, status, signIn, register, signOut, refresh, updateUser: setUser, applyAuth }),
    [user, organizer, status, signIn, register, signOut, refresh, applyAuth],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside <SessionProvider>');
  return context;
}

/** Where an account type lands after signing in. */
export function homeFor(role: Role): string {
  if (role === 'ADMIN' || role === 'STAFF') return '/admin';
  return '/account';
}
