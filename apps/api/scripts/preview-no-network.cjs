/**
 * Preload for the local preview fixture: blocks outbound HTTP from the
 * process it is loaded into (fetch, http, https), except to localhost. Used so
 * running bootstrap for a local preview never calls Wikimedia, Google or any
 * other service. Each blocked call fails the way a network error would, and
 * bootstrap already treats those steps as optional.
 */
const http = require('node:http');
const https = require('node:https');

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const hostOf = (input) => {
  try {
    if (typeof input === 'string') return new URL(input).hostname;
    if (input instanceof URL) return input.hostname;
    if (input && typeof input.url === 'string') return new URL(input.url).hostname;
    if (input && (input.hostname || input.host)) return String(input.hostname || input.host).split(':')[0];
  } catch { /* fall through */ }
  return '';
};
const blocked = (host) => {
  const error = new Error(`[preview] outbound request to ${host || 'unknown host'} blocked (local preview)`);
  error.code = 'ENETUNREACH';
  return error;
};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const host = hostOf(input);
  if (LOCAL.has(host)) return realFetch(input, init);
  return Promise.reject(blocked(host));
};
for (const mod of [http, https]) {
  for (const name of ['request', 'get']) {
    const real = mod[name];
    mod[name] = function guarded(...args) {
      const host = hostOf(args[0]);
      if (LOCAL.has(host)) return real.apply(this, args);
      throw blocked(host);
    };
  }
}
