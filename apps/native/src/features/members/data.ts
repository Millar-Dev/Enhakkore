import { ApiError, type MemberCard, type Relationship } from '@enhakkore/api-client';
import { api } from '@/core/api';

/** What the Follow button says, as on the website. */
export function followLabelKey(rel: Relationship): 'following' | 'followBack' | 'follow' {
  return rel.following ? 'following' : rel.followsYou ? 'followBack' : 'follow';
}

/** The friendship button: already friends, accept theirs, waiting on ours, or add. */
export function friendState(rel: Relationship): 'friends' | 'accept' | 'sent' | 'add' {
  if (rel.friend) return 'friends';
  if (rel.friendRequest?.incoming) return 'accept';
  if (rel.friendRequest) return 'sent';
  return 'add';
}

export function canOpenChat(rel: Relationship): boolean {
  return rel.canMessage || !!rel.conversation;
}

/** Website member links (/u/:username) as the app's member screen. */
export function memberPath(username: string | null | undefined): string | null {
  return username ? `/members/${encodeURIComponent(username)}` : null;
}

/**
 * Profiles open by username (/u/:username on the website). Follower
 * notifications link by member id (/members/:id), so when no username matches
 * a signed-in member, look the key up as an id.
 */
export async function loadMember(key: string, signedIn: boolean): Promise<MemberCard> {
  try {
    return await api.members.card(key);
  } catch (error) {
    if (signedIn && error instanceof ApiError && error.status === 404) return api.members.byId(key);
    throw error;
  }
}

/** "@amani · Arusha" style second line. */
export function personLine(p: { username: string | null; city: string | null; country?: string | null }): string {
  return [p.username ? `@${p.username}` : null, p.city ?? p.country ?? null].filter(Boolean).join(' · ');
}

export type FriendsTab = 'friends' | 'requests' | 'following' | 'followers';
export const FRIENDS_TABS: readonly FriendsTab[] = ['friends', 'requests', 'following', 'followers'];
