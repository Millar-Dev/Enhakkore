/**
 * App links (change A7): which Enhakkore web addresses open inside the phone
 * app, and where each one lands there.
 *
 * One list, read by both sides:
 * - the website publishes it in /.well-known/apple-app-site-association and
 *   /.well-known/assetlinks.json, so iOS and Android know the app may open
 *   these addresses;
 * - the app uses `appRouteFor` to turn an incoming address into a screen.
 *
 * Only member-facing pages are listed. Admin, payment, sign-in and password
 * reset pages always stay on the website. An address the app cannot show yet
 * is opened in the in-app browser instead, so a listed link never dead-ends.
 */

/** The website's own hosts. A link to any other host is external. */
export const APP_LINK_HOSTS = ['theenhakkore.com', 'www.theenhakkore.com'] as const;

export interface AppLinkRule {
  /** Website path pattern; `:name` matches one segment. */
  web: string;
  /** App route, using the same `:name` segments. */
  app: string;
}

/** Most specific first. */
export const APP_LINK_RULES: readonly AppLinkRule[] = [
  { web: '/', app: '/' },
  { web: '/activities/:slug', app: '/activities/:slug' },
  { web: '/events/:slug', app: '/events/:slug' },
  { web: '/experiences', app: '/experiences' },
  { web: '/experiences/places/:slug', app: '/experiences/places/:slug' },
  { web: '/experiences/communities/:slug', app: '/communities/:slug' },
  { web: '/experiences/gaming', app: '/gaming' },
  { web: '/experiences/gaming/communities', app: '/gaming/communities' },
  { web: '/experiences/gaming/games/:slug', app: '/gaming/games/:slug' },
  { web: '/travel', app: '/travel' },
  { web: '/travel/:slug', app: '/travel/:slug' },
  { web: '/impact', app: '/impact' },
  { web: '/impact/:slug', app: '/impact/:slug' },
  { web: '/experiences/predictions', app: '/predictions' },
  { web: '/experiences/predictions/match/:id', app: '/predictions/match/:id' },
  // Bet slips (booking codes) stay on the website; in the app their links open Predictions (store rules).
  { web: '/experiences/predictions/p/:id', app: '/predictions' },
  { web: '/chats', app: '/chats' },
  { web: '/chats/c/:slug', app: '/communities/:slug/chat' },
  { web: '/account/messages/:id', app: '/chats/direct/:id' },
  { web: '/account/chats/:id', app: '/chats/group/:id' },
  { web: '/account/notifications', app: '/account/notifications' },
  { web: '/account/profile', app: '/account/profile' },
  { web: '/account/settings', app: '/account/settings' },
  { web: '/legal', app: '/legal' },
  { web: '/legal/:doc', app: '/legal/:doc' },
  { web: '/u/:username', app: '/members/:username' },
  { web: '/members/:id', app: '/members/:id' },
  { web: '/recaps/:id', app: '/recaps/:id' },
  { web: '/account/trips', app: '/account/trips' },
  { web: '/account/reservations', app: '/account/reservations' },
  { web: '/account/requests', app: '/account/requests' },
  { web: '/account/passes', app: '/account/passes' },
  { web: '/account/passes/:reference', app: '/account/passes/:reference' },
  { web: '/account/scanner', app: '/account/scanner' },
  { web: '/account/applications/:reference', app: '/account/applications/:reference' },
  { web: '/account/study-groups', app: '/study-groups' },
  { web: '/experiences/study-groups', app: '/study-groups' },
  { web: '/nia', app: '/nia' },
  { web: '/host', app: '/host' },
  { web: '/voting/:slug', app: '/voting/:slug' },
  // My Account screens in the app.
  { web: '/account/payments', app: '/account/payments' },
  { web: '/account/saved', app: '/account/saved' },
  { web: '/account/held-posts', app: '/account/held-posts' },
  { web: '/account/experiences', app: '/account/experiences' },
  { web: '/account/hosting', app: '/account/hosting' },
  { web: '/account/host', app: '/account/hosting' },
  { web: '/account/host/new', app: '/host' },
  { web: '/account/host/activities/:id', app: '/account/hosting/activity/:id' },
  { web: '/faq', app: '/account/help' },
  { web: '/contact', app: '/account/help' },
  // Listing screens in the app.
  { web: '/experiences/study-groups/new', app: '/study-groups/new' },
  { web: '/private-trips', app: '/private-trips' },
  { web: '/account/messages', app: '/chats' },
  { web: '/account/chats', app: '/chats' },
  { web: '/account/gaming', app: '/gaming/me' },
  { web: '/discovery', app: '/' },
  // Gaming screens in the app (the tournament catch-all last).
  { web: '/experiences/gaming/groups', app: '/gaming/groups' },
  { web: '/experiences/gaming/groups/:slug', app: '/gaming/groups/:slug' },
  { web: '/experiences/gaming/guilds', app: '/gaming/guilds' },
  { web: '/experiences/gaming/guilds/register', app: '/gaming/guilds/register' },
  { web: '/experiences/gaming/guilds/:slug', app: '/gaming/groups/:slug' },
  { web: '/experiences/gaming/matches/:id', app: '/gaming/matches/:id' },
  { web: '/experiences/gaming/match-finder', app: '/gaming/match-finder' },
  { web: '/experiences/gaming/competitions', app: '/gaming/competitions' },
  { web: '/experiences/gaming/sessions', app: '/gaming/sessions' },
  { web: '/experiences/gaming/sessions/:slug', app: '/gaming/sessions/:slug' },
  { web: '/experiences/gaming/tournaments', app: '/gaming/tournaments' },
  { web: '/experiences/gaming/tournaments/new', app: '/gaming/tournaments/new' },
  { web: '/experiences/gaming/tournaments/:slug', app: '/gaming/tournaments/:slug' },
  { web: '/experiences/gaming/leaderboards', app: '/gaming/leaderboards' },
  { web: '/experiences/gaming/games', app: '/gaming/games' },
  { web: '/experiences/suggest', app: '/suggest' },
  { web: '/experiences/gaming/:slug', app: '/gaming/tournaments/:slug' },
];

/** Never claimed by the app, even if a rule above would match. */
export const WEB_ONLY_PREFIXES = ['/admin', '/signin', '/join', '/forgot-password', '/reset-password', '/account/chats/open', '/donate', '/.well-known'] as const;

/** Slugs, ids and usernames only: no encoded characters, no `.` or `..`. */
const SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._~-]{1,120}$/;

function match(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/').filter(Boolean);
  const got = path.split('/').filter(Boolean);
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    if (want[i].startsWith(':')) {
      if (!SEGMENT.test(got[i])) return null;
      params[want[i].slice(1)] = got[i];
    } else if (want[i] !== got[i]) {
      return null;
    }
  }
  return params;
}

/** Is this one of the website's own addresses (https only)? */
export function isEnhakkoreUrl(url: URL): boolean {
  return url.protocol === 'https:' && (APP_LINK_HOSTS as readonly string[]).includes(url.hostname.toLowerCase());
}

/**
 * The app screen for a website address, or null when the address is not one
 * the app opens (another site, a web-only page, or an unknown path).
 * Query strings and fragments are dropped; nothing from them reaches a screen.
 */
export function appRouteFor(input: string | URL): string | null {
  let url: URL;
  try {
    url = typeof input === 'string' ? new URL(input) : input;
  } catch {
    return null;
  }
  if (!isEnhakkoreUrl(url)) return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (WEB_ONLY_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return null;
  for (const rule of APP_LINK_RULES) {
    const params = match(rule.web, path);
    if (params) return rule.app.replace(/:([A-Za-z]+)/g, (_, name: string) => params[name]);
  }
  return null;
}

/** Paths for Apple's association file: each rule, with `*` for a segment. */
export function appleLinkComponents(): { '/': string; comment?: string; exclude?: boolean }[] {
  return [
    ...WEB_ONLY_PREFIXES.map((prefix) => ({ '/': `${prefix}/*`, exclude: true })),
    ...APP_LINK_RULES.map((rule) => ({ '/': rule.web.replace(/:[A-Za-z]+/g, '*') })),
  ];
}

/** How a link the app does not open itself should be handled. */
export type ExternalLinkAction = 'app' | 'in-app-browser' | 'system' | 'refuse';

/**
 * Safe handling for any link a member taps (messages, listings, profiles):
 * - Enhakkore addresses the app knows → the app screen;
 * - other Enhakkore addresses → the in-app browser;
 * - other https sites → the in-app browser (the member sees the address);
 * - phone, email, WhatsApp and maps links → the phone's own app;
 * - anything else (javascript:, data:, file:, intent:, plain http…) → refused.
 */
export function linkAction(input: string): ExternalLinkAction {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return 'refuse';
  }
  if (appRouteFor(url)) return 'app';
  if (url.protocol === 'https:') return 'in-app-browser';
  if (['tel:', 'mailto:', 'sms:', 'whatsapp:', 'geo:', 'maps:'].includes(url.protocol)) return 'system';
  return 'refuse';
}
