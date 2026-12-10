import type { CommunityDetail, CommunityTile } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * Communities and their groups: the same endpoints as the website's community
 * page (GET /public/xp/communities/:slug, join, leave, people, notifications).
 * Managing (roles, announcements, chat switch, join requests) stays on the
 * website for now.
 */

export const communityKey = (slug: string) => ['community', slug] as const;

export function useCommunity(slug: string) {
  return useQuery({ queryKey: communityKey(slug), queryFn: () => api.communities.get(slug) });
}

export type CommunityTab = 'overview' | 'groups' | 'posts' | 'events' | 'members';

/** Groups open on Overview; communities on Groups (as on the website). */
export function tabsFor(c: CommunityDetail['community']): CommunityTab[] {
  return c.kind === 'GROUP' ? ['overview', 'posts', 'events', 'members'] : ['overview', 'groups', 'posts', 'events', 'members'];
}

export function firstTab(c: CommunityDetail['community']): CommunityTab {
  return c.kind === 'GROUP' ? 'overview' : 'groups';
}

/** 'public' | 'approval' | 'private': the access label key. */
export function accessKey(accessType: string | undefined): 'public' | 'approval' | 'private' {
  return accessType === 'PRIVATE' ? 'private' : accessType === 'APPROVAL' || accessType === 'PAID' ? 'approval' : 'public';
}

/** What the main button says for someone not yet in. */
export function joinLabelKey(c: CommunityDetail['community']): 'request' | 'joinGroup' | 'joinCommunity' | 'privateGroup' {
  if (c.accessType === 'PRIVATE') return 'privateGroup';
  if (c.accessType === 'APPROVAL' || c.accessType === 'PAID') return 'request';
  return c.kind === 'GROUP' || !c.official ? 'joinGroup' : 'joinCommunity';
}

/** Website order: my groups first, then by size, then by name; split into topic and local groups. */
export function sortGroups<T extends CommunityTile & { mine: boolean }>(groups: T[], filter = ''): { topic: T[]; local: T[] } {
  const needle = filter.trim().toLowerCase();
  const list = groups
    .filter((g) => !needle || `${g.name} ${g.region ?? ''}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || b.members - a.members || a.name.localeCompare(b.name));
  return { topic: list.filter((g) => !g.region), local: list.filter((g) => !!g.region) };
}

/** Website community and group pages live at /experiences/communities/:slug. */
export function slugFromHref(href: string): string | null {
  const m = /^\/experiences\/communities\/([^/?#]+)\/?$/.exec(href);
  return m ? decodeURIComponent(m[1]!) : null;
}
