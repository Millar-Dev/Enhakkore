/**
 * A small, dependency-free client for the Enhakkore API.
 *
 * It mirrors the website's request rules (apps/web/src/lib/api.ts) — bearer
 * token, JSON bodies, the API's `{ error: { code, message, fields } }` shape —
 * but has no browser dependencies: where the token lives, and what happens
 * when a session ends, are supplied by the app.
 */

export interface TokenStore {
  get(): Promise<string | null> | string | null;
  set(token: string | null): Promise<void> | void;
}

export interface ClientOptions {
  /** e.g. https://enhakkore.onrender.com/api — no trailing slash needed. */
  baseUrl: string;
  tokens: TokenStore;
  /** Called once when the API says the session is no longer valid (401 on an authorised call). */
  onSessionEnded?: () => void;
  /** Sent as `X-Client` so server logs can tell app traffic apart. */
  clientName?: string;
  /** Sent as `Accept-Language`. */
  language?: () => string | undefined;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /**
   * Money, hosting and voting need a confirmed email: the API refuses them with 403
   * `email_unconfirmed` before writing anything. When given, this is called (one call
   * shared by requests refused together) to let the member type the emailed code over
   * the same screen; if it resolves true, the same request is sent again once.
   */
  confirmEmail?: () => Promise<boolean>;
}

export interface RequestOptions {
  body?: unknown;
  /** Pass `null` to send no token even when signed in (sign-in, sign-up). */
  token?: string | null;
  signal?: AbortSignal;
  /** Overrides the default timeout for slow calls such as uploads. */
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/** Error codes the client produces itself, beside the API's own codes. */
export const CLIENT_ERROR = {
  offline: 'network_unreachable',
  timeout: 'timeout',
  badResponse: 'bad_response',
} as const;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.details = details;
  }

  /** True when the request never reached the API (no signal, DNS, timeout). */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export function normaliseBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  return /\/api$/.test(trimmed) ? trimmed : `${trimmed}/api`;
}

export interface ApiClient {
  readonly baseUrl: string;
  request<T>(method: string, path: string, options?: RequestOptions): Promise<T>;
  get<T>(path: string, options?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}

export function createClient(options: ClientOptions): ApiClient {
  const baseUrl = normaliseBaseUrl(options.baseUrl);
  const doFetch = options.fetchImpl ?? fetch;
  const defaultTimeout = options.timeoutMs ?? 20_000;
  let ending = false;
  let confirming: Promise<boolean> | null = null;

  function askToConfirmEmail(): Promise<boolean> {
    if (!options.confirmEmail) return Promise.resolve(false);
    if (!confirming) {
      confirming = options.confirmEmail().catch(() => false).finally(() => {
        confirming = null;
      });
    }
    return confirming;
  }

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    try {
      return await send<T>(method, path, opts);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 403 &&
        error.code === 'email_unconfirmed' &&
        opts.token === undefined &&
        (await askToConfirmEmail())
      ) {
        // Nothing was written by the refused request, so sending it again is safe.
        return send<T>(method, path, opts);
      }
      throw error;
    }
  }

  async function send<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const token = opts.token === undefined ? await options.tokens.get() : opts.token;
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    if (opts.body !== undefined && !(isFormData(opts.body))) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.clientName) headers['X-Client'] = options.clientName;
    const language = options.language?.();
    if (language) headers['Accept-Language'] = language;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? defaultTimeout);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onAbort);

    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`, {
        method,
        headers,
        body: opts.body === undefined ? undefined : isFormData(opts.body) ? (opts.body as BodyInit) : JSON.stringify(opts.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (opts.signal?.aborted) throw error;
      const timedOut = controller.signal.aborted;
      throw new ApiError(0, timedOut ? CLIENT_ERROR.timeout : CLIENT_ERROR.offline, timedOut ? 'The request took too long.' : 'Could not reach Enhakkore.');
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (response.ok) throw new ApiError(response.status, CLIENT_ERROR.badResponse, 'Unexpected response from Enhakkore.');
      }
    }

    if (!response.ok) {
      const err = (data as { error?: { code?: string; message?: string; fields?: Record<string, string>; details?: unknown } } | null)?.error;
      if (response.status === 401 && token && opts.token === undefined && !ending) {
        // A 401 ends only the session this request was sent with. If the phone has moved on since
        // (signed out, renewed its token, or another member signed in), the answer is about an
        // older session and must not sign out the current one.
        const current = await options.tokens.get();
        if (current === token && !ending) {
          ending = true;
          try {
            await options.tokens.set(null);
            options.onSessionEnded?.();
          } finally {
            ending = false;
          }
        }
      }
      throw new ApiError(response.status, err?.code ?? `http_${response.status}`, err?.message ?? 'Something went wrong.', err?.fields, err?.details);
    }
    return data as T;
  }

  return {
    baseUrl,
    request,
    get: (path, opts) => request('GET', path, opts),
    post: (path, body, opts) => request('POST', path, { ...opts, body }),
    put: (path, body, opts) => request('PUT', path, { ...opts, body }),
    patch: (path, body, opts) => request('PATCH', path, { ...opts, body }),
    delete: (path, opts) => request('DELETE', path, opts),
  };
}

function isFormData(value: unknown): boolean {
  return typeof FormData !== 'undefined' && value instanceof FormData;
}

/** Builds a query string, skipping empty values. */
export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return '';
  return `?${entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')}`;
}
