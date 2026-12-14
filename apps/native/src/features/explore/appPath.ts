import { appRouteFor } from '@enhakkore/shared';
import { isReady, type Navigator } from '@/core/links';

/**
 * Website paths found inside listings (cards, community activity rows, group
 * tiles) → the app screen that shows them. Listing screens use this instead of
 * opening the website: a path the app has no screen for gives null, and the
 * caller leaves it untappable rather than sending the member to the website.
 *
 * LOCAL covers listing pages built in the app whose website rule is not yet in
 * packages/shared (appLinks.ts); once it is, the shared rule takes over.
 */
const LOCAL: readonly [string, string][] = [
  ['/private-trips', '/private-trips'],
  ['/experiences/study-groups/new', '/study-groups/new'],
  // Account Centre pages whose app home is a tab or hub (links Nia and listings give).
  ['/account/messages', '/chats'],
  ['/account/chats', '/chats'],
  ['/account/host', '/host'],
  ['/account/gaming', '/gaming'],
  ['/discovery', '/'],
];

/** A website address or path → its path, when it is one of the website's own; else null. */
export function enhakkorePath(link: string | null | undefined): string | null {
  if (!link) return null;
  if (link.startsWith('/') && !link.startsWith('//')) return link;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && ['theenhakkore.com', 'www.theenhakkore.com'].includes(url.hostname.toLowerCase()) ? `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}

export function appPathFor(href: string | null | undefined): string | null {
  if (!href || !href.startsWith('/') || href.startsWith('//')) return null;
  const path = href.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  const local = LOCAL.find(([web]) => web === path);
  if (local) return local[1];
  const route = appRouteFor(`https://theenhakkore.com${path}`);
  return route && isReady(route) ? route : null;
}

/** Opens a listing's website path on its app screen; false when there is none. */
export function openAppPath(href: string | null | undefined, router: Navigator): boolean {
  const route = appPathFor(href);
  if (!route) return false;
  router.push(route);
  return true;
}
