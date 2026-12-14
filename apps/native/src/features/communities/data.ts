import type { CommunityDetail, CommunityTile, RoleChange } from '@enhakkore/api-client';
import { useQuery } from '@tanstack/react-query';
import { api, client } from '@/core/api';

/**
 * Communities and their groups: the same endpoints as the website's community
 * page (GET /public/xp/communities/:slug, join, leave, people, notifications),
 * and the same management endpoints (members, roles, add, announcements, chat
 * switch, join requests). Pictures and other settings stay on the website.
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

/* ------------------------------ Managing ------------------------------ */

export const ROLE_ORDER: Record<string, number> = { OWNER: 0, ADMIN: 1, MODERATOR: 2, MEMBER: 3 };

/**
 * The role changes to offer on a member, mirroring the server's rules (the
 * server still checks each one): owners and Enhakkore staff change anyone but
 * the owner; admins appoint moderators and remove members but do not touch
 * other admins or make admins; moderators only remove plain members. Nobody
 * changes themselves here (they leave instead).
 */
export function roleChangesFor(
  me: { role: string | null; isStaff: boolean; userId: string | null },
  target: { userId: string; role: string },
): RoleChange[] {
  if (target.role === 'OWNER' || target.userId === me.userId) return [];
  const without = (list: RoleChange[]) => list.filter((r) => r !== target.role);
  if (me.isStaff || me.role === 'OWNER') return without(['ADMIN', 'MODERATOR', 'MEMBER', 'REMOVE']);
  if (me.role === 'ADMIN') return target.role === 'ADMIN' ? [] : without(['MODERATOR', 'MEMBER', 'REMOVE']);
  if (me.role === 'MODERATOR') return target.role === 'MEMBER' ? ['REMOVE'] : [];
  return [];
}

/** Active members, managers first, then by name. */
export function sortMembers<T extends { role: string; status: string; name: string }>(rows: T[], filter = ''): T[] {
  const q = filter.trim().toLowerCase();
  return rows
    .filter((r) => r.status === 'ACTIVE' && (!q || r.name.toLowerCase().includes(q) || ((r as { username?: string | null }).username ?? '').toLowerCase().includes(q)))
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.name.localeCompare(b.name));
}

/* --------------------------- Private groups ---------------------------- */

/**
 * The invitation token from what a member pastes: the whole invitation link
 * (…/experiences/communities/<slug>?invite=<token>) or just the token.
 */
export function inviteToken(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const m = /[?&]invite=([A-Za-z0-9_-]{8,100})(?:[&#]|$)/.exec(v);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{8,100}$/.test(v) ? v : null;
}

/** POST /community/groups/:slug/join with the group password or an invitation, as the website does. */
export const joinPrivate = (slug: string, input: { password: string } | { invite: string }) =>
  client.post<{ joined: boolean; status?: string; message?: string; chatId?: string | null }>(`/community/groups/${encodeURIComponent(slug)}/join`, input);

/** Group pictures (cover and logo) — POST /community/xp/communities/:slug/look. */
export const saveLook = (slug: string, input: { coverImage?: string; logoUrl?: string }) => client.post<{ ok: true }>(`/community/xp/communities/${encodeURIComponent(slug)}/look`, input);
