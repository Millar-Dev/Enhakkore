/**
 * Typed calls for the existing API, grouped by area. Each feature of the app
 * adds its own group here as it is built, always matching an endpoint that
 * already exists on the server (the server stays the source of truth).
 */
import type { AuthResponse, PublicUser } from '@enhakkore/shared';
import { query, type ApiClient } from './client';

export interface SessionResponse {
  user: PublicUser;
  organizer: unknown | null;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  dateOfBirth: string; // YYYY-MM-DD
  acceptedTerms: true;
  country?: string;
  city?: string;
  username?: string;
  phone?: string;
}

export interface AppConfig {
  minimumVersion: { ios: string; android: string };
  latestVersion: string;
  features: string[];
  maintenance: string | null;
}

export function endpoints(client: ApiClient) {
  return {
    health: () => client.get<{ status: string; version: string }>('/health', { token: null }),
    appConfig: () => client.get<AppConfig>('/app/config', { token: null }),

    auth: {
      /** `code` is the 6-digit authenticator code when the API answers `two_factor_required`. */
      login: (email: string, password: string, code?: string) =>
        client.post<AuthResponse>('/auth/login', { email, password, remember: true, ...(code ? { code } : {}) }, { token: null }),
      register: (input: RegisterInput) => client.post<AuthResponse>('/auth/register', input, { token: null }),
      session: () => client.get<SessionResponse>('/auth/session'),
      logout: () => client.post<{ ok: true }>('/auth/logout'),
      renew: () => client.post<{ token: string; expiresAt: string | null }>('/auth/session/renew'),
      forgotPassword: (email: string) =>
        client.post<{ ok: true; message: string; emailConnected: boolean }>('/auth/forgot-password', { email }, { token: null }),
      resetWithCode: (email: string, code: string, password: string) =>
        client.post<AuthResponse>('/auth/reset-password/code', { email, code, password }, { token: null }),
      usernameAvailable: (username: string) =>
        client.get<{ username: string; available: boolean; reason: string | null }>(`/public/username-available${query({ u: username })}`, { token: null }),
    },

    me: {
      update: (patch: Partial<Pick<PublicUser, 'name' | 'country' | 'city' | 'bio' | 'interests' | 'locale'>>) => client.patch<PublicUser>('/me', patch),
      registerDevice: (token: string, platform: 'IOS' | 'ANDROID', extra: { locale?: string; appVersion?: string } = {}) =>
        client.post<{ ok: true }>('/me/devices', { token, platform, ...extra }),
      removeDevice: (token: string) => client.post<{ ok: true }>('/me/devices/remove', { token }),
      deleteAccount: (password: string) => client.post<{ ok: true }>('/me/delete-account', { password, confirm: 'DELETE' }),
    },
  };
}

export type Endpoints = ReturnType<typeof endpoints>;
