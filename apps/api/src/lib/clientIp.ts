import { BlockList, isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

/**
 * The visitor's real address, for sign-in records, sessions, the audit log and
 * every IP-keyed limit (all of which read `req.ip`).
 *
 * In production the API sits behind more than one proxy: the request passes
 * through Render's internal network (private 10.x addresses) and possibly a
 * Cloudflare edge before it reaches us. Express's `trust proxy = 1` trusted
 * exactly one hop, so `req.ip` was one of Render's internal machines
 * (seen in the security centre as 10.19x.x.x for every member).
 *
 * Each proxy appends the address it received the request from to
 * X-Forwarded-For, so the chain read from the right is: the proxy that
 * connected to us, then what it saw, and so on. We walk it from the right:
 *  - skip addresses that can only belong to the hosting network (private,
 *    loopback, link-local, carrier-grade NAT), never a visitor on the internet;
 *  - if that leads to a Cloudflare edge, step past that one hop, because the
 *    address before it is the one Cloudflare itself received the request from;
 *  - stop at the first public address: that is the visitor. Anything further
 *    left was supplied by the visitor and is never trusted, so a forged
 *    X-Forwarded-For header cannot choose the address we record.
 * A direct connection with no proxy (local development, tests) keeps the
 * socket address, or the header value when the socket is local, as before.
 */

const internal = new BlockList();
internal.addSubnet('10.0.0.0', 8, 'ipv4');
internal.addSubnet('172.16.0.0', 12, 'ipv4');
internal.addSubnet('192.168.0.0', 16, 'ipv4');
internal.addSubnet('100.64.0.0', 10, 'ipv4'); // carrier-grade NAT / cloud internal
internal.addSubnet('127.0.0.0', 8, 'ipv4');
internal.addSubnet('169.254.0.0', 16, 'ipv4');
internal.addSubnet('::1', 128, 'ipv6');
internal.addSubnet('fc00::', 7, 'ipv6');
internal.addSubnet('fe80::', 10, 'ipv6');

/** Cloudflare's published edge ranges (cloudflare.com/ips). */
const cloudflare = new BlockList();
for (const cidr of [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
]) {
  const [net, bits] = cidr.split('/');
  cloudflare.addSubnet(net, Number(bits), 'ipv4');
}
for (const cidr of ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32']) {
  const [net, bits] = cidr.split('/');
  cloudflare.addSubnet(net, Number(bits), 'ipv6');
}

/** One address as it appears in a socket or X-Forwarded-For entry; null if it is not an IP address. */
function normalise(raw: string | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value); // [v6]:port
  if (bracketed) value = bracketed[1];
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(value);
  if (v4WithPort) value = v4WithPort[1];
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value); // IPv4-mapped IPv6
  if (mapped) value = mapped[1];
  return isIP(value) ? value.toLowerCase() : null;
}

const family = (ip: string) => (isIP(ip) === 6 ? 'ipv6' : 'ipv4');
const isInternal = (ip: string) => internal.check(ip, family(ip));
const isCloudflare = (ip: string) => cloudflare.check(ip, family(ip));

/** The visitor's address from the socket address and the X-Forwarded-For header. */
export function clientIpFrom(remote: string | undefined, forwarded: string | string[] | undefined): string | undefined {
  const header = Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '';
  const chain = [remote, ...header.split(',').reverse()].map(normalise);
  const first = chain[0];
  if (!first) return remote || undefined;
  let i = 0;
  const next = () => (i + 1 < chain.length ? chain[i + 1] : null);
  while (isInternal(chain[i]!) && next()) i += 1;
  if (isCloudflare(chain[i]!) && next() && !isInternal(next()!)) i += 1;
  return chain[i]!;
}

/** Sets `req.ip` to the visitor's real address for everything after it. */
export function clientIpMiddleware(req: Request, _res: Response, next: NextFunction) {
  const ip = clientIpFrom(req.socket?.remoteAddress, req.headers['x-forwarded-for']);
  Object.defineProperty(req, 'ip', { value: ip, configurable: true, enumerable: true, writable: true });
  next();
}
