import dns from 'node:dns/promises';
import net from 'node:net';
import { coordsFromMapsLink } from './osm';

/**
 * Reads a link the team pastes when adding a place, and suggests details to
 * check:
 *  - Google Maps link → the exact pin and the place name (nothing else is read
 *    from Google);
 *  - Instagram, TikTok, Facebook, X, WhatsApp → kept as the place's social links
 *    (those sites are not read);
 *  - the business's own website → name, description, phone, email, address,
 *    map position, opening hours, menu link and social links from the page's
 *    public tags, and its own photos offered as suggestions.
 * Booking sites and review sites are never read: their listings belong to them.
 */

const UA = 'Enhakkore-Place-Reader/1.0 (+https://enhakkore-one.vercel.app)';
const NOT_READ = /(^|\.)(booking\.com|airbnb\.[a-z.]+|tripadvisor\.[a-z.]+|expedia\.[a-z.]+|hotels\.com|agoda\.com|trivago\.[a-z.]+|yelp\.[a-z.]+)$/i;
const SOCIAL: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/i, 'Instagram'],
  [/(^|\.)tiktok\.com$/i, 'TikTok'],
  [/(^|\.)(facebook|fb)\.com$/i, 'Facebook'],
  [/(^|\.)(x|twitter)\.com$/i, 'X'],
  [/(^|\.)(wa\.me|whatsapp\.com)$/i, 'WhatsApp'],
  [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i, 'YouTube'],
  [/(^|\.)linkedin\.com$/i, 'LinkedIn'],
];
const GOOGLE_MAPS = /(^|\.)google\.[a-z.]+$|(^|\.)goo\.gl$|^maps\.app\.goo\.gl$/i;

export interface LinkSuggestion {
  kind: 'GOOGLE_MAPS' | 'SOCIAL' | 'WEBSITE';
  name: string | null;
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  openingHours: { days: string; hours: string }[];
  menuUrl: string | null;
  socials: { label: string; url: string }[];
  /** The business's own pictures, as suggestions only: use them with the business's permission. */
  images: string[];
  notes: string[];
}

const empty = (kind: LinkSuggestion['kind']): LinkSuggestion => ({ kind, name: null, description: null, phone: null, email: null, website: null, address: null, latitude: null, longitude: null, openingHours: [], menuUrl: null, socials: [], images: [], notes: [] });

export const socialLabel = (url: URL) => SOCIAL.find(([re]) => re.test(url.hostname))?.[1] ?? null;

/** Only public internet addresses — never this server, the private network or cloud metadata. */
function privateAddress(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80') || v6.startsWith('::ffff:127.') || v6.startsWith('::ffff:10.') || v6.startsWith('::ffff:192.168.');
}

async function assertPublic(url: URL) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only web links (http or https) can be read.');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('That link uses an unusual port and cannot be read.');
  const records = await dns.lookup(url.hostname, { all: true }).catch(() => []);
  if (records.length === 0) throw new Error('That website could not be found.');
  if (records.some((r) => privateAddress(r.address))) throw new Error('That address cannot be read.');
}

type Fetcher = typeof fetch;
let http: Fetcher = (...args) => fetch(...args);
export function setLinkFetch(next: Fetcher | null) {
  http = next ?? ((...args) => fetch(...args));
}
let checkHost = assertPublic;
/** Tests use a stand-in website, so the address check is relaxed there. */
export function setHostCheck(next: ((url: URL) => Promise<void>) | null) {
  checkHost = next ?? assertPublic;
}

/** Follows a Google Maps short link to the full map address (redirects only; no page is read). */
async function expandShortMapsLink(start: URL): Promise<URL> {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    if (!GOOGLE_MAPS.test(url.hostname)) break;
    if (!/goo\.gl/.test(url.hostname) && (coordsFromMapsLink(url.href) || url.pathname.includes('/maps/place/'))) return url;
    const ok = await checkHost(url).then(() => true, () => false);
    if (!ok) break;
    const response = await http(url, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const next = response && response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    await response?.body?.cancel().catch(() => undefined);
    if (!next) break;
    url = new URL(next, url);
  }
  if (!GOOGLE_MAPS.test(url.hostname) || /goo\.gl/.test(url.hostname)) throw new Error('That short Google Maps link could not be opened. Open it in your browser and copy the full address from the address bar.');
  return url;
}

/** Downloads at most 1.5 MB of a page, following up to 4 redirects, each checked again. */
async function fetchPage(start: URL): Promise<{ url: URL; html: string }> {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    await checkHost(url);
    const response = await http(url, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(12_000) });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      url = new URL(response.headers.get('location')!, url);
      continue;
    }
    if (!response.ok) throw new Error(`The website answered ${response.status}.`);
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('html')) throw new Error('That link is not a web page.');
    const reader = response.body?.getReader();
    if (!reader) return { url, html: await response.text() };
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      chunks.push(value);
      if (size > 1_500_000) {
        await reader.cancel();
        break;
      }
    }
    return { url, html: Buffer.concat(chunks).toString('utf8') };
  }
  throw new Error('That link redirects too many times.');
}

const decode = (text: string) => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/\s+/g, ' ').trim();
function meta(html: string, key: string) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0];
  const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
  return content ? decode(content) : null;
}

/** schema.org data (JSON-LD) for a business: the most reliable public description a site gives of itself. */
function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const value = JSON.parse(match[1]!.trim());
      const items = Array.isArray(value) ? value : value?.['@graph'] ? value['@graph'] : [value];
      for (const item of items) if (item && typeof item === 'object') out.push(item);
    } catch {
      /* a broken block is skipped */
    }
  }
  return out;
}
const BUSINESS = /LocalBusiness|Hotel|Lodging|Restaurant|BarOrPub|CafeOrCoffeeShop|FoodEstablishment|Resort|BedAndBreakfast|Hostel|TouristAttraction|NightClub|Organization/i;

export async function readLink(raw: string): Promise<LinkSuggestion> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('That does not look like a web link.');
  }
  if (NOT_READ.test(url.hostname)) throw new Error('Booking and review sites are not read: their listings and photos belong to them. Paste the business’s own website, Instagram or a Google Maps link instead.');

  if (GOOGLE_MAPS.test(url.hostname) && (url.pathname.includes('/maps') || url.hostname.includes('goo.gl'))) {
    const out = empty('GOOGLE_MAPS');
    // Short links shared from phones (maps.app.goo.gl/…): follow only the redirect to the full Google Maps address.
    if (/goo\.gl/.test(url.hostname)) url = await expandShortMapsLink(url);
    const coords = coordsFromMapsLink(url.href);
    if (coords) {
      out.latitude = coords.latitude;
      out.longitude = coords.longitude;
    }
    const name = /\/maps\/place\/([^/@]+)/.exec(url.pathname)?.[1];
    if (name) out.name = decodeURIComponent(name.replace(/\+/g, ' ')).slice(0, 160);
    out.notes.push(coords ? 'The pin comes from the link. Only the position and name are taken from Google.' : 'No position was found in this link. Open the place in Google Maps and copy the full address.');
    return out;
  }

  const social = socialLabel(url);
  if (social) {
    const out = empty('SOCIAL');
    out.socials.push({ label: social, url: url.href.split('?')[0]! });
    const handle = url.pathname.split('/').filter(Boolean)[0];
    if (handle && social !== 'WhatsApp') out.name = handle.replace(/^@/, '').replace(/[._]/g, ' ');
    out.notes.push(`${social} pages are not read; the link is saved so visitors can open it.`);
    return out;
  }

  const { url: final, html } = await fetchPage(url);
  const out = empty('WEBSITE');
  out.website = `${final.protocol}//${final.host}${final.pathname === '/' ? '' : final.pathname}`.slice(0, 500);
  out.name = meta(html, 'og:site_name') ?? meta(html, 'og:title') ?? (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ? decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)![1]!) : null);
  out.description = meta(html, 'og:description') ?? meta(html, 'description');
  const ogImage = meta(html, 'og:image');
  if (ogImage) out.images.push(new URL(ogImage, final).href);

  for (const item of jsonLd(html)) {
    const type = String(Array.isArray(item['@type']) ? (item['@type'] as string[]).join(' ') : item['@type'] ?? '');
    if (!BUSINESS.test(type)) continue;
    if (typeof item.name === 'string') out.name = item.name;
    if (typeof item.description === 'string' && !out.description) out.description = decode(item.description);
    if (typeof item.telephone === 'string') out.phone = item.telephone;
    if (typeof item.email === 'string') out.email = item.email.replace(/^mailto:/, '');
    const address = item.address as Record<string, string> | string | undefined;
    if (typeof address === 'string') out.address = address;
    else if (address) out.address = [address.streetAddress, address.addressLocality, address.addressRegion, address.addressCountry].filter((v) => typeof v === 'string').join(', ') || null;
    const geo = item.geo as { latitude?: number | string; longitude?: number | string } | undefined;
    if (geo?.latitude && geo?.longitude && Math.abs(Number(geo.latitude)) <= 90 && Math.abs(Number(geo.longitude)) <= 180) {
      out.latitude = Number(geo.latitude);
      out.longitude = Number(geo.longitude);
    }
    const hours = item.openingHours;
    if (typeof hours === 'string') out.openingHours = [{ days: 'Hours', hours }];
    else if (Array.isArray(hours)) out.openingHours = hours.filter((h): h is string => typeof h === 'string').slice(0, 10).map((h) => ({ days: h.split(' ')[0] ?? 'Hours', hours: h.split(' ').slice(1).join(' ') || h }));
    const menu = item.hasMenu ?? item.menu;
    if (typeof menu === 'string') out.menuUrl = new URL(menu, final).href;
    const image = item.image;
    for (const src of (Array.isArray(image) ? image : [image]).slice(0, 6)) {
      const href = typeof src === 'string' ? src : (src as { url?: string } | undefined)?.url;
      if (href) out.images.push(new URL(href, final).href);
    }
    const sameAs = Array.isArray(item.sameAs) ? item.sameAs : typeof item.sameAs === 'string' ? [item.sameAs] : [];
    for (const link of sameAs) {
      try {
        const u = new URL(String(link));
        const label = socialLabel(u);
        if (label) out.socials.push({ label, url: u.href });
      } catch {
        /* skip */
      }
    }
  }

  // Social links and phone/email links in the page itself.
  for (const match of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    const href = decode(match[1]!);
    if (href.startsWith('tel:') && !out.phone) out.phone = href.slice(4).trim();
    else if (href.startsWith('mailto:') && !out.email) out.email = href.slice(7).split('?')[0]!.trim();
    else {
      try {
        const u = new URL(href, final);
        const label = socialLabel(u);
        if (label && u.pathname.length > 1 && !/share|intent|sharer/i.test(u.pathname)) out.socials.push({ label, url: u.href.split('?')[0]! });
        if (!out.menuUrl && /menu/i.test(u.pathname) && u.host === final.host) out.menuUrl = u.href;
      } catch {
        /* skip */
      }
    }
  }
  const seen = new Set<string>();
  out.socials = out.socials.filter((s) => !seen.has(s.label) && !!seen.add(s.label)).slice(0, 8);
  out.images = [...new Set(out.images)].filter((src) => /^https:\/\//.test(src)).slice(0, 8);
  out.name = out.name?.slice(0, 160) ?? null;
  out.description = out.description?.slice(0, 2000) ?? null;
  out.notes.push('Details come from the business’s own website. Check them, and use its photos only with the business’s permission.');
  return out;
}
