import type { DsIconName } from '@/components/ds/icons';

/**
 * The website's six main destinations — the same list, order, icons and
 * active rules for the desktop header and the bottom tab bar. Do not add
 * destinations here: everything else lives inside one of these, in the
 * menu, or in My Account.
 */
export interface Destination {
  key: 'explore' | 'experiences' | 'chats' | 'travel' | 'impact' | 'predictions';
  href: string;
  label: string;
  icon: DsIconName;
  /** Whether this destination owns the current path (so it stays lit on its detail pages). */
  owns: (pathname: string) => boolean;
}

/** Explore owns the activity, event and community pages that sit under /experiences/* for historical reasons. */
const EXPLORE_PATHS = ['/activities', '/events', '/community', '/discovery', '/recaps', '/stories', '/voting', '/weekend', '/experiences/communities', '/experiences/sports', '/experiences/nightlife', '/experiences/entertainment', '/experiences/arts', '/experiences/learning', '/experiences/events', '/experiences/clubs', '/experiences/study-groups', '/experiences/discover', '/experiences/create', '/experiences/host', '/experiences/suggest', '/experiences/c/', '/experiences/plan', '/experiences/publish'];
const under = (p: string, list: string[]) => list.some((x) => p === x || p.startsWith(x.endsWith('/') ? x : `${x}/`));

export const DESTINATIONS: Destination[] = [
  { key: 'explore', href: '/', label: 'Explore', icon: 'explore', owns: (p) => p === '/' || under(p, EXPLORE_PATHS) },
  { key: 'experiences', href: '/experiences', label: 'Experiences', icon: 'experiences', owns: (p) => p === '/experiences' || under(p, ['/experiences/places', '/experiences/guided']) || /^\/experiences\/[^/]+$/.test(p) && !under(p, EXPLORE_PATHS) && !p.startsWith('/experiences/predictions') && !p.startsWith('/experiences/gaming') },
  { key: 'chats', href: '/chats', label: 'Chats', icon: 'chats', owns: (p) => under(p, ['/chats', '/account/messages', '/account/chats', '/account/groups']) },
  { key: 'travel', href: '/travel', label: 'Travel', icon: 'travel', owns: (p) => under(p, ['/travel', '/trips', '/destinations', '/private-trips', '/catering', '/deals']) },
  { key: 'impact', href: '/impact', label: 'Impact', icon: 'impact', owns: (p) => under(p, ['/impact', '/donate']) },
  { key: 'predictions', href: '/experiences/predictions', label: 'Predictions', icon: 'predictions', owns: (p) => under(p, ['/experiences/predictions', '/experiences/sports/clubs']) },
];

/** The destination that owns a path, if any. */
export function activeDestination(pathname: string): Destination | undefined {
  // Most specific first, so /experiences/predictions is never lit as Experiences.
  return DESTINATIONS.find((d) => d.key === 'predictions' && d.owns(pathname)) ?? DESTINATIONS.find((d) => d.owns(pathname));
}
