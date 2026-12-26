import { askEmailConfirm } from './emailGate';
import { askReauth, heldReauthToken } from './reauth';

/**
 * Single entry point for talking to the Enhakkore API.
 *
 * Public marketplace pages render on the server and call `apiGet` directly.
 * Signed-in areas run in the browser and call `apiFetch`, which attaches the
 * stored bearer token. Nothing else in the app constructs a URL or reads the
 * token — swapping to cookie sessions later is a change in this file alone.
 */

/**
 * Accepts the API host with or without the `/api` suffix and with or without a
 * trailing slash — `https://x.onrender.com`, `…/`, `…/api` all work. That is
 * the most common mistake when pasting this into a hosting dashboard.
 */
function normaliseApiUrl(raw: string | undefined): string {
  // An empty or relative value (a hosting variable left blank) cannot be
  // fetched from the server, so it is treated as not set.
  const given = (raw ?? '').trim();
  const base = (/^https?:\/\//i.test(given) ? given : 'http://localhost:4000').replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

export const API_URL = normaliseApiUrl(process.env.NEXT_PUBLIC_API_URL);
export const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL || API_URL.replace(/\/api$/, '');

const TOKEN_KEY = 'enhakkore.token';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Field-level messages from the API's validation errors. */
  readonly fields: Record<string, string>;
  /** Extra facts some refusals carry (e.g. the new price when a ticket's price changed). */
  readonly details?: unknown;

  constructor(status: number, message: string, code = 'error', fields: Record<string, string> = {}, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.details = details;
  }
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    // "Keep me signed in" keeps the token on this device; otherwise it lives
    // only until the browser is closed.
    return window.localStorage.getItem(TOKEN_KEY) ?? window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, options: { remember?: boolean } = {}) {
  if (typeof window === 'undefined') return;
  try {
    // Unless told otherwise, a new token goes where the current one was (so a
    // password change keeps the member's "Keep me signed in" choice).
    const remember = options.remember ?? !(window.sessionStorage.getItem(TOKEN_KEY) && !window.localStorage.getItem(TOKEN_KEY));
    window.sessionStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(TOKEN_KEY);
    if (token) (remember ? window.localStorage : window.sessionStorage).setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable (private mode) — the session simply won't persist */
  }
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Override the Next.js fetch cache for server-side calls. */
  revalidate?: number | false;
  token?: string | null;
  /** Internal: this is already the repeat after "Confirm it's you", so do not ask again. */
  reauthRetry?: boolean;
  /** Internal: this is already the repeat after "Confirm your email", so do not ask again. */
  emailRetry?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  try {
    return await send<T>(path, options);
  } catch (error) {
    // A sensitive team action the API wants confirmed: show "Confirm it's you"
    // and, once confirmed, repeat the same request once with the step-up token.
    if (
      error instanceof ApiError &&
      error.status === 403 &&
      error.code === 'reauth_required' &&
      typeof window !== 'undefined' &&
      !options.reauthRetry &&
      options.token === undefined &&
      path !== '/auth/reauth' &&
      (await askReauth())
    ) {
      return send<T>(path, { ...options, reauthRetry: true });
    }
    // Money, hosting and voting need a confirmed email: take the code over the same
    // screen and, once confirmed, repeat the same request once (nothing was written).
    if (
      error instanceof ApiError &&
      error.status === 403 &&
      error.code === 'email_unconfirmed' &&
      typeof window !== 'undefined' &&
      !options.emailRetry &&
      options.token === undefined &&
      (await askEmailConfirm())
    ) {
      return request<T>(path, { ...options, emailRetry: true });
    }
    throw error;
  }
}

async function send<T>(path: string, options: RequestOptions): Promise<T> {
  const { body, revalidate, token: explicitToken, headers, reauthRetry: _retry, emailRetry: _emailRetry, ...rest } = options;
  const token = explicitToken !== undefined ? explicitToken : getToken();
  // Only the signed-in browser session ever carries a step-up token.
  const reauth = explicitToken === undefined ? heldReauthToken(token) : null;

  const response = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(reauth ? { 'X-Reauth': reauth } : {}),
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(revalidate !== undefined ? { next: { revalidate: revalidate === false ? 0 : revalidate } } : {}),
  });

  const text = await response.text();
  const payload = text ? safeParse(text) : null;

  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string; fields?: Record<string, string>; details?: unknown } })
      ?.error;
    throw new ApiError(
      response.status,
      error?.message ?? 'Something went wrong. Please try again.',
      error?.code ?? 'error',
      error?.fields ?? {},
      error?.details,
    );
  }

  return payload as T;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PUT', body }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>(path, { ...options, method: 'DELETE' }),
};

/**
 * Server-side read used by public pages.
 *
 * Returns `null` rather than throwing when the API is unreachable, so a page
 * can render its own "we could not load this" state instead of a 500. Every
 * caller is expected to handle null — that is the point.
 */
export async function apiGet<T>(path: string, revalidate: number | false = 60): Promise<T | null> {
  try {
    // A sleeping API (Render's free plan takes up to a minute to wake) must
    // never hold a page — or a whole build — hostage. After 8 seconds the page
    // renders its own fallback and is regenerated on a later visit.
    return await request<T>(path, { method: 'GET', revalidate, token: null, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    console.error(`[web] API read failed: ${path}`, error instanceof Error ? error.message : error);
    return null;
  }
}

/** Builds a querystring, dropping empty values so URLs stay clean. */
export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : '';
}
