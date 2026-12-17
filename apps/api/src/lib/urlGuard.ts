import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

/**
 * Shared guard for every server-side request to a URL a person supplied
 * (the "add a place from a link" reader, website enrichment, chat-image safety
 * checks, imported logos…). It exists to stop Server-Side Request Forgery:
 * a pasted link that points the server at its own loopback, the private
 * network, or the cloud metadata service (169.254.169.254) instead of a real
 * public website.
 *
 * Two layers, both needed:
 *  1. `assertHttpUrl` — only http/https, only the normal web ports.
 *  2. `validatingLookup` — the DNS resolver the connection itself uses. Every
 *     address the name resolves to is classified, and a private, loopback,
 *     link-local, carrier-NAT, multicast or metadata address refuses the
 *     connection. Because the *connection* resolves through this same
 *     function, there is no gap between "checked" and "connected": a name that
 *     resolves to a public address when first checked and a private one a
 *     moment later (DNS rebinding) is still refused, because the refused
 *     resolution is the one the socket would have used.
 *
 * `safeFetch` ties them together with a bounded body, a timeout and manual
 * redirect handling so each hop is re-resolved and re-validated.
 */

/** A resolved address that must never be reached from the server. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  // Not a literal address we understand — treat as unsafe rather than guess.
  return true;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT 100.64/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local incl. 169.254.169.254 cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0/24 IETF protocol assignments
  if (a === 192 && b === 168) return true; // private 192.168/16
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99/24 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 benchmarking
  if (a >= 224) return true; // 224/4 multicast + 240/4 reserved incl. 255.255.255.255
  return false;
}

/** Expands any IPv6 form (incl. "::", embedded IPv4 and a zone id) to eight 16-bit groups. */
function expandIpv6(input: string): number[] | null {
  let ip = input.split('%')[0]!; // drop any zone id (fe80::1%eth0)
  // An embedded IPv4 tail (::ffff:1.2.3.4) becomes two hex groups.
  const v4 = /(.*:)((?:\d{1,3}\.){3}\d{1,3})$/.exec(ip);
  if (v4) {
    const octets = v4[2]!.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => n < 0 || n > 255)) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    ip = `${v4[1]}${hi}:${lo}`;
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  let groups: string[];
  if (halves.length === 2) {
    const left = halves[0] ? halves[0]!.split(':') : [];
    const right = halves[1] ? halves[1]!.split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = ip.split(':');
  }
  if (groups.length !== 8) return null;
  const out = groups.map((g) => (g === '' ? 0 : parseInt(g, 16)));
  if (out.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return out;
}

function isPrivateIpv6(ip: string): boolean {
  const h = expandIpv6(ip);
  if (!h) return true;
  const embeddedV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  const allZeroExceptLast = h.slice(0, 7).every((n) => n === 0);
  if (allZeroExceptLast && (h[7] === 0 || h[7] === 1)) return true; // :: unspecified, ::1 loopback
  if ((h[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((h[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  // IPv4-mapped ::ffff:a.b.c.d (/96) — classify the embedded IPv4.
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) return isPrivateIpv4(embeddedV4(h[6]!, h[7]!));
  // Deprecated IPv4-compatible ::a.b.c.d — classify too (but :: / ::1 handled above).
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return isPrivateIpv4(embeddedV4(h[6]!, h[7]!));
  if (h[0] === 0x0064 && h[1] === 0xff9b) return isPrivateIpv4(embeddedV4(h[6]!, h[7]!)); // 64:ff9b::/96 NAT64
  if (h[0] === 0x2002) return isPrivateIpv4(embeddedV4(h[1]!, h[2]!)); // 2002::/16 6to4, embeds IPv4
  return false;
}

/** Only real web links: http/https on the usual ports, never a literal private address. Throws a person-facing message otherwise. */
export function assertHttpUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only web links (http or https) can be read.');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('That link uses an unusual port and cannot be read.');
  // A literal IP in the URL never reaches `validatingLookup` — Node connects to
  // it without a DNS step — so it must be classified here, synchronously.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host)) throw new Error('That address cannot be read.');
}

export class SsrfBlockedError extends Error {
  code = 'ESSRFBLOCKED';
  constructor(address: string) {
    super(`That address cannot be read.`);
    this.name = 'SsrfBlockedError';
    this.address = address;
  }
  address: string;
}

type LookupAllCb = (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void;
type LookupOneCb = (err: NodeJS.ErrnoException | null, address: string, family: number) => void;

/**
 * A drop-in replacement for `dns.lookup` that refuses to resolve to any
 * address the server must not reach. Pass it as the `lookup` option of an
 * http(s) request and the socket connects only to a validated public address —
 * the very address that was checked, so rebinding cannot slip a private one in.
 */
export function validatingLookup(hostname: string, options: dns.LookupOneOptions | dns.LookupAllOptions | number | LookupOneCb, callback?: LookupAllCb | LookupOneCb): void {
  const cb = (typeof options === 'function' ? options : callback)!;
  const opts: dns.LookupAllOptions = typeof options === 'object' ? { ...options, all: true } : { all: true };
  dns.lookup(hostname, opts, (err, addresses: dns.LookupAddress[] | unknown) => {
    if (err) return (cb as LookupAllCb)(err, []);
    const list = Array.isArray(addresses) ? addresses : [];
    for (const a of list) {
      if (isPrivateIp(a.address)) return (cb as LookupAllCb)(new SsrfBlockedError(a.address) as NodeJS.ErrnoException, []);
    }
    if (list.length === 0) return (cb as LookupAllCb)(new SsrfBlockedError('(none)') as NodeJS.ErrnoException, []);
    const wantAll = typeof options === 'object' && (options as dns.LookupAllOptions).all;
    if (wantAll) return (cb as LookupAllCb)(null, list);
    const family = typeof options === 'number' ? options : typeof options === 'object' ? (options as dns.LookupOneOptions).family ?? 0 : 0;
    const pick = (family ? list.find((a) => a.family === family) : undefined) ?? list[0]!;
    (cb as LookupOneCb)(null, pick.address, pick.family);
  });
}

export interface SafeFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** 'manual' (default) returns 3xx without following; 'follow' follows up to maxRedirects, re-validating each hop. */
  redirect?: 'manual' | 'follow';
  maxRedirects?: number;
  /** Largest body accepted; the connection is dropped once it is exceeded. */
  maxBytes?: number;
  /** What a body over `maxBytes` becomes: 'truncate' (default) keeps what arrived; 'error' rejects instead. */
  onTooBig?: 'truncate' | 'error';
  timeoutMs?: number;
  signal?: AbortSignal;
}

const NO_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

/**
 * Fetches a user-supplied URL safely: scheme/port checked, every DNS hop
 * validated at connect time, body size and time bounded. Returns a standard
 * `Response`. A blocked address throws `SsrfBlockedError`.
 */
export async function safeFetch(input: string | URL, init: SafeFetchInit = {}): Promise<Response> {
  const maxRedirects = init.redirect === 'follow' ? init.maxRedirects ?? 4 : 0;
  let url = input instanceof URL ? input : new URL(String(input));
  for (let hop = 0; ; hop++) {
    assertHttpUrl(url);
    const res = await requestOnce(url, init);
    const status = res.status;
    const location = res.headers.get('location');
    if (maxRedirects > 0 && status >= 300 && status < 400 && location) {
      if (hop >= maxRedirects) throw new Error('That link redirects too many times.');
      await res.body?.cancel().catch(() => undefined);
      url = new URL(location, url);
      continue;
    }
    return res;
  }
}

function requestOnce(url: URL, init: SafeFetchInit): Promise<Response> {
  const mod = url.protocol === 'https:' ? https : http;
  const maxBytes = init.maxBytes ?? 16 * 1024 * 1024;
  return new Promise<Response>((resolve, reject) => {
    const req = mod.request(
      url,
      { method: init.method ?? 'GET', headers: init.headers, lookup: validatingLookup as unknown as typeof dns.lookup },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let tooBig = false;
        let settled = false;
        res.on('data', (chunk: Buffer) => {
          if (tooBig) return;
          size += chunk.length;
          if (size > maxBytes) {
            tooBig = true;
            if (init.onTooBig === 'error') {
              settled = true;
              reject(new Error('That file is too large.'));
            }
            res.destroy();
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish());
        res.on('close', () => finish());
        res.on('error', (e) => reject(e));
        function finish() {
          if (settled) return;
          settled = true;
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) headers.set(k, v.join(', '));
            else if (typeof v === 'string') headers.set(k, v);
          }
          const status = res.statusCode ?? 502;
          const body = NO_BODY_STATUS.has(status) ? null : Buffer.concat(chunks);
          resolve(new Response(body, { status, headers }));
        }
      },
    );
    req.on('error', (e) => reject(e));
    const timeoutMs = init.timeoutMs;
    if (timeoutMs) {
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`Request to ${url.hostname} timed out.`)));
    }
    if (init.signal) {
      if (init.signal.aborted) req.destroy(new Error('aborted'));
      else init.signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
    }
    if (init.body != null) req.write(typeof init.body === 'string' ? init.body : Buffer.from(init.body));
    req.end();
  });
}
