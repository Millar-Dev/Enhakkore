import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { assertHttpUrl, isPrivateIp, safeFetch, SsrfBlockedError, validatingLookup } from '../src/lib/urlGuard';
import { readLink, setHostCheck, setLinkFetch } from '../src/services/linkReader';

/**
 * Security check 2 — Server-Side Request Forgery on the "add a place from a
 * link" reader and the shared URL guard behind it.
 *
 * The reader fetches a URL a staff member pastes. These tests prove the guard
 * refuses to point the server at itself, the private network or the cloud
 * metadata service, across scheme tricks, IP encodings, IPv6 forms, userinfo
 * tricks and redirect hops, while leaving a genuine public website importable.
 */

/* --------------------- isPrivateIp: the address classifier --------------------- */

describe('sec2 · isPrivateIp classifier', () => {
  const mustBlock = [
    // IPv4 loopback / private / link-local / metadata / CGNAT / this-network / multicast
    '127.0.0.1', '127.1.2.3', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.1',
    '192.168.0.1', '169.254.169.254', '169.254.0.1', '0.0.0.0', '0.1.2.3', '100.64.0.1',
    '100.127.255.255', '192.0.0.1', '198.18.0.1', '224.0.0.1', '239.255.255.255', '255.255.255.255',
    // IPv6 loopback / unspecified / unique-local / link-local / multicast
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'ff02::1',
    // IPv6 embeddings of dangerous IPv4 (the forms a crafted DNS record can return)
    '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:10.0.0.1', '::ffff:192.168.1.1',
    '::ffff:172.16.0.1', '::127.0.0.1', '64:ff9b::169.254.169.254', '2002:a9fe:a9fe::1', // 6to4 embeds 169.254.169.254
  ];
  for (const ip of mustBlock) {
    test(`blocks ${ip}`, () => assert.equal(isPrivateIp(ip), true, `${ip} should be classified private/unsafe`));
  }

  const mustAllow = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '11.0.0.1', '2606:4700:4700::1111', '2a00:1450:4001:800::200e'];
  for (const ip of mustAllow) {
    test(`allows public ${ip}`, () => assert.equal(isPrivateIp(ip), false, `${ip} should be treated as public`));
  }

  test('garbage is treated as unsafe', () => {
    assert.equal(isPrivateIp('not-an-ip'), true);
    assert.equal(isPrivateIp(''), true);
  });
});

/* --------------------- assertHttpUrl: scheme and port --------------------- */

describe('sec2 · assertHttpUrl', () => {
  for (const bad of ['file:///etc/passwd', 'gopher://x/', 'ftp://x/', 'data:text/html,x', 'ws://x/']) {
    test(`rejects scheme ${bad}`, () => assert.throws(() => assertHttpUrl(new URL(bad)), /http or https/));
  }
  test('rejects an unusual port', () => assert.throws(() => assertHttpUrl(new URL('http://example.com:22/')), /unusual port/));
  test('accepts http/https on normal ports', () => {
    assert.doesNotThrow(() => assertHttpUrl(new URL('http://example.com/')));
    assert.doesNotThrow(() => assertHttpUrl(new URL('https://example.com:443/')));
  });
});

/* --------------------- validatingLookup: the connect-time boundary --------------------- */

describe('sec2 · validatingLookup refuses at resolution time', () => {
  const lookup = (host: string) =>
    new Promise<{ err: Error | null; addr?: string }>((resolve) =>
      validatingLookup(host, { all: false }, ((err: Error | null, addr: string) => resolve({ err, addr })) as Parameters<typeof validatingLookup>[2]),
    );

  test('loopback literal is refused', async () => {
    const { err } = await lookup('127.0.0.1');
    assert.ok(err, 'expected refusal');
    assert.equal((err as SsrfBlockedError).code, 'ESSRFBLOCKED');
  });
  test('"localhost" (resolves to loopback) is refused — this is the rebinding defence', async () => {
    const { err } = await lookup('localhost');
    assert.ok(err, 'a name resolving to a private address must be refused, not just a private string');
  });
  test('metadata literal is refused', async () => {
    const { err } = await lookup('169.254.169.254');
    assert.ok(err);
  });
  test('public literal resolves normally', async () => {
    const { err, addr } = await lookup('8.8.8.8');
    assert.equal(err, null);
    assert.equal(addr, '8.8.8.8');
  });
});

/* --------------------- safeFetch end-to-end --------------------- */

describe('sec2 · safeFetch', () => {
  test('cloud metadata literal (default port 80) is refused synchronously', async () => {
    await assert.rejects(safeFetch('http://169.254.169.254/latest/meta-data/'), /cannot be read/);
  });
  test('a hostname that RESOLVES to a private address is refused at connect (DNS rebinding defence)', async () => {
    // "localhost" is a name (not a literal) so it goes through validatingLookup.
    await assert.rejects(safeFetch('http://localhost/'), (e: Error) => e instanceof SsrfBlockedError || /cannot be read/.test(e.message));
  });
  test('non-http scheme refused', async () => {
    await assert.rejects(safeFetch('file:///etc/passwd'), /http or https/);
  });
  test('odd port refused', async () => {
    await assert.rejects(safeFetch('http://example.com:9000/'), /unusual port/);
  });
});

/* --------------------- A real internal service is NOT reachable --------------------- */

describe('sec2 · an internal service is reachable by raw http but not through the guard', () => {
  let server: http.Server;
  let port = 0;
  before(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><title>internal-secret</title></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  test('raw http CAN reach it (proving the service is real)', async () => {
    const body = await new Promise<string>((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/`, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => resolve(b)); }).on('error', reject);
    });
    assert.match(body, /internal-secret/);
  });

  test('safeFetch CANNOT reach it', async () => {
    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`));
  });

  test('readLink CANNOT reach it (the real feature path)', async () => {
    await assert.rejects(readLink(`http://127.0.0.1:${port}/`), /cannot be read|unusual port|could not be found/);
  });
});

/* --------------------- readLink blocks the full SSRF payload set --------------------- */

describe('sec2 · readLink blocks SSRF payloads before any request', () => {
  const payloads: [string, string][] = [
    ['loopback', 'http://127.0.0.1/'],
    ['loopback name', 'http://localhost/'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['private 10/8', 'http://10.0.0.5/'],
    ['private 172.16/12', 'http://172.16.0.1/'],
    ['private 192.168/16', 'http://192.168.1.1/'],
    ['this-network 0.0.0.0', 'http://0.0.0.0/'],
    ['decimal IP of 127.0.0.1', 'http://2130706433/'],
    ['hex IP of 127.0.0.1', 'http://0x7f000001/'],
    ['octal IP of 127.0.0.1', 'http://017700000001/'],
    ['userinfo trick to metadata', 'http://trusted.example.com@169.254.169.254/'],
    ['file scheme', 'file:///etc/passwd'],
    ['gopher scheme', 'gopher://127.0.0.1:70/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv4-mapped metadata', 'http://[::ffff:169.254.169.254]/'],
  ];
  for (const [label, url] of payloads) {
    test(`blocks ${label}`, async () => {
      await assert.rejects(readLink(url), (e: Error) => {
        assert.match(e.message, /cannot be read|could not be found|http or https|unusual port/);
        return true;
      });
    });
  }
});

/* --------------------- Redirect-based SSRF: every hop is re-validated --------------------- */

describe('sec2 · redirect hops are re-validated', () => {
  // A relaxed host check that treats one stand-in public host as reachable but
  // uses the REAL private-address rules for everything else, so we can prove a
  // public page that 302-redirects to an internal IP is refused on the 2nd hop.
  before(() => {
    setHostCheck(async (url: URL) => {
      assertHttpUrl(url);
      if (url.hostname === 'public.example') return; // the (pretend) legitimate site
      // Any IP literal is classified directly; anything else is refused in this test.
      if (!isPrivateIp(url.hostname)) return;
      throw new Error('That address cannot be read.');
    });
  });
  after(() => {
    setHostCheck(null);
    setLinkFetch(null);
  });

  test('a public page redirecting to 169.254.169.254 is refused at the redirect hop', async () => {
    const seen: string[] = [];
    setLinkFetch(async (input: Parameters<typeof fetch>[0]) => {
      const href = String(input instanceof URL ? input.href : input);
      seen.push(href);
      if (href.startsWith('http://public.example')) {
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
      }
      // If we ever get here the guard failed to stop the internal hop.
      return new Response('LEAKED', { status: 200, headers: { 'content-type': 'text/html' } });
    });
    await assert.rejects(readLink('http://public.example/place'), /cannot be read/);
    assert.ok(seen.includes('http://public.example/place'), 'first hop was requested');
    assert.ok(!seen.some((u) => u.includes('169.254.169.254')), 'the internal redirect target was never requested');
  });
});

/* --------------------- A genuine public website still imports --------------------- */

describe('sec2 · a real public website still imports (no false positive)', () => {
  before(() => {
    setHostCheck(async (url: URL) => { assertHttpUrl(url); }); // stand-in site, as other tests do
    setLinkFetch(async () =>
      new Response(
        `<html><head>
          <meta property="og:site_name" content="Bahari Beach Bistro"/>
          <meta property="og:description" content="Fresh seafood by the sea."/>
          <script type="application/ld+json">${JSON.stringify({ '@type': 'Restaurant', name: 'Bahari Beach Bistro', telephone: '+255 22 111 2222', address: { streetAddress: '1 Ocean Rd', addressLocality: 'Dar es Salaam', addressCountry: 'TZ' } })}</script>
        </head><body>Welcome</body></html>`,
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
      ),
    );
  });
  after(() => { setHostCheck(null); setLinkFetch(null); });

  test('parses a legitimate restaurant site', async () => {
    const out = await readLink('https://bahari-bistro.example/');
    assert.equal(out.kind, 'WEBSITE');
    assert.equal(out.name, 'Bahari Beach Bistro');
    assert.equal(out.phone, '+255 22 111 2222');
    assert.match(out.address ?? '', /Ocean Rd/);
  });
});
