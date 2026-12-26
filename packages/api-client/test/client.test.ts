import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, createClient, normaliseBaseUrl, query } from '../src/client';
import { endpoints } from '../src/endpoints';

type Call = { url: string; init: RequestInit };

function fakeFetch(respond: (call: Call) => { status: number; body?: unknown; raw?: string } | Error) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    const result = respond(call);
    if (result instanceof Error) throw result;
    const text = result.raw ?? (result.body === undefined ? '' : JSON.stringify(result.body));
    return new Response(text, { status: result.status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function memoryTokens(initial: string | null = null) {
  let value = initial;
  return { get: () => value, set: (next: string | null) => { value = next; }, peek: () => value };
}

test('base URL always ends in /api', () => {
  assert.equal(normaliseBaseUrl('https://x.test'), 'https://x.test/api');
  assert.equal(normaliseBaseUrl('https://x.test/api/'), 'https://x.test/api');
});

test('query skips empty values and encodes', () => {
  assert.equal(query({ a: 'x y', b: undefined, c: '', d: 0 }), '?a=x%20y&d=0');
  assert.equal(query({}), '');
});

test('sends bearer token, JSON body, client and language headers', async () => {
  const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true } }));
  const client = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('tok'), fetchImpl: impl, clientName: 'enhakkore-app/0.1.0', language: () => 'sw' });
  await client.post('/me/devices', { token: 'abc', platform: 'IOS' });
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(calls[0].url, 'https://x.test/api/me/devices');
  assert.equal(h.Authorization, 'Bearer tok');
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h['X-Client'], 'enhakkore-app/0.1.0');
  assert.equal(h['Accept-Language'], 'sw');
  assert.equal(calls[0].init.body, JSON.stringify({ token: 'abc', platform: 'IOS' }));
});

test('sign-in sends no token even when one is stored', async () => {
  const { impl, calls } = fakeFetch(() => ({ status: 200, body: { token: 'new', user: {}, organizer: null } }));
  const api = endpoints(createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('old'), fetchImpl: impl }));
  await api.auth.login('a@b.c', 'pw');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, undefined);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { email: 'a@b.c', password: 'pw', remember: true });
});

test('API errors keep code, message and fields', async () => {
  const { impl } = fakeFetch(() => ({ status: 422, body: { error: { code: 'validation_error', message: 'Please check', fields: { email: 'bad' } } } }));
  const client = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens(), fetchImpl: impl });
  await assert.rejects(client.get('/x'), (e: unknown) => e instanceof ApiError && e.status === 422 && e.code === 'validation_error' && e.fields?.email === 'bad');
});

test('two-factor prompt surfaces as its own code', async () => {
  const { impl } = fakeFetch(() => ({ status: 401, body: { error: { code: 'two_factor_required', message: 'Enter the code' } } }));
  const tokens = memoryTokens(null);
  let ended = 0;
  const api = endpoints(createClient({ baseUrl: 'https://x.test', tokens, fetchImpl: impl, onSessionEnded: () => { ended++; } }));
  await assert.rejects(api.auth.login('a@b.c', 'pw'), (e: unknown) => e instanceof ApiError && e.code === 'two_factor_required');
  assert.equal(ended, 0, 'a failed sign-in is not a session ending');
});

test('401 on an authorised call clears the token once and reports it', async () => {
  const { impl } = fakeFetch(() => ({ status: 401, body: { error: { code: 'unauthorized', message: 'Sign in' } } }));
  const tokens = memoryTokens('tok');
  let ended = 0;
  const client = createClient({ baseUrl: 'https://x.test', tokens, fetchImpl: impl, onSessionEnded: () => { ended++; } });
  await assert.rejects(client.get('/auth/session'));
  assert.equal(tokens.peek(), null);
  assert.equal(ended, 1);
});

test('a late 401 for a token that has since been replaced leaves the newer session alone', async () => {
  // The request goes out with the first member's token; before it answers, the phone signs out
  // and another member signs in. The late 401 is about the old session only.
  const tokens = memoryTokens('old-token');
  let ended = 0;
  const impl = (async () => {
    tokens.set('new-token');
    return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Sign in' } }), { status: 401 });
  }) as unknown as typeof fetch;
  const client = createClient({ baseUrl: 'https://x.test', tokens, fetchImpl: impl, onSessionEnded: () => { ended++; } });
  await assert.rejects(client.get('/auth/session'), (e: unknown) => e instanceof ApiError && e.status === 401);
  assert.equal(tokens.peek(), 'new-token');
  assert.equal(ended, 0);
});

test('a late 401 after signing out does not report a second session ending', async () => {
  const tokens = memoryTokens('old-token');
  let ended = 0;
  const impl = (async () => {
    tokens.set(null);
    return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Sign in' } }), { status: 401 });
  }) as unknown as typeof fetch;
  const client = createClient({ baseUrl: 'https://x.test', tokens, fetchImpl: impl, onSessionEnded: () => { ended++; } });
  await assert.rejects(client.get('/me/notifications'));
  assert.equal(tokens.peek(), null);
  assert.equal(ended, 0);
});

test('network failures become status 0 with an offline code', async () => {
  const { impl } = fakeFetch(() => new TypeError('Network request failed'));
  const client = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens(), fetchImpl: impl });
  await assert.rejects(client.get('/health'), (e: unknown) => e instanceof ApiError && e.isNetwork && e.code === 'network_unreachable');
});

test('slow responses time out', async () => {
  const impl = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
  const client = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens(), fetchImpl: impl, timeoutMs: 30 });
  await assert.rejects(client.get('/health'), (e: unknown) => e instanceof ApiError && e.code === 'timeout');
});

test('email confirmation: asks once, then repeats the refused request once', async () => {
  let confirmed = false;
  const { impl, calls } = fakeFetch(() =>
    confirmed ? { status: 201, body: { ok: true } } : { status: 403, body: { error: { code: 'email_unconfirmed', message: 'Confirm your email address to continue.' } } },
  );
  let asked = 0;
  const client = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('tok'), fetchImpl: impl, confirmEmail: async () => { asked += 1; confirmed = true; return true; } });
  const [a, b] = await Promise.all([client.post('/voting/x/vote', { candidateId: 'c1' }), client.post('/bookings', { tripDateId: 'd1' })]);
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, { ok: true });
  assert.equal(asked, 1, 'requests refused together share one question');
  assert.equal(calls.length, 4);
  assert.equal(calls[2].init.body, calls[0].init.body, 'the same body is sent again');
});

test('email confirmation: cancelling, or no handler, gives the original error and no repeat', async () => {
  const refuse = () => ({ status: 403, body: { error: { code: 'email_unconfirmed', message: 'Confirm your email address to continue.' } } });
  const cancelled = fakeFetch(refuse);
  const c1 = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('tok'), fetchImpl: cancelled.impl, confirmEmail: async () => false });
  await assert.rejects(c1.post('/bookings', {}), (e: unknown) => e instanceof ApiError && e.code === 'email_unconfirmed');
  assert.equal(cancelled.calls.length, 1);

  const none = fakeFetch(refuse);
  const c2 = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('tok'), fetchImpl: none.impl });
  await assert.rejects(c2.post('/bookings', {}), (e: unknown) => e instanceof ApiError && e.code === 'email_unconfirmed');
  assert.equal(none.calls.length, 1);

  // Still refused after "confirming" (e.g. a stale answer): no loop, one repeat only.
  const stubborn = fakeFetch(refuse);
  const c3 = createClient({ baseUrl: 'https://x.test', tokens: memoryTokens('tok'), fetchImpl: stubborn.impl, confirmEmail: async () => true });
  await assert.rejects(c3.post('/bookings', {}), (e: unknown) => e instanceof ApiError && e.code === 'email_unconfirmed');
  assert.equal(stubborn.calls.length, 2);
});
