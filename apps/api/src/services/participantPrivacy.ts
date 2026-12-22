import type { Prisma } from '@prisma/client';
import { hasPermission } from '@enhakkore/shared';
import { blockedSet } from './social';

/**
 * Who may be named to one viewer in a list of people taking part in something: the guests of an
 * invitation, the members of a community, the people going to an activity or event, the travellers
 * on a trip.
 *
 *  - A suspended (or deleted) account is not named.
 *  - Two people are not named to each other when either has blocked the other.
 *  - The viewer always sees their own entry.
 *
 * This is one rule on top of the others, never instead of them: age safety (services/ageSafety.ts),
 * hidden profiles and the invisible website owner (services/ownerPresence.ts) are applied by each
 * list as well. Totals are not changed, so a count never says who was left out.
 *
 * Not for the lists organisers and managers use to look after places and requests, nor for
 * Enhakkore's team: those stay complete, so a block cannot be used to avoid being managed.
 */
export async function participantWhere(viewerId: string | null | undefined): Promise<Prisma.UserWhereInput> {
  if (!viewerId) return { status: 'ACTIVE' };
  const blocked = await blockedSet(viewerId);
  return { OR: [{ id: viewerId }, { status: 'ACTIVE', id: { notIn: [...blocked] } }] };
}

/** The same rule as a check on one loaded person, for lists that are filtered after loading. */
export async function participantFilter(viewerId: string | null | undefined): Promise<(user: { id: string; status: string }) => boolean> {
  const blocked = viewerId ? await blockedSet(viewerId) : new Set<string>();
  return (user) => user.id === viewerId || (user.status === 'ACTIVE' && !blocked.has(user.id));
}

/** A recap's page. A private activity's recap opens with that activity's address, like its own page. */
export function recapHref(id: string, activity?: { slug: string; visibility: string } | null): string {
  return `/recaps/${id}${activity && activity.visibility !== 'PUBLIC' ? `?activity=${encodeURIComponent(activity.slug)}` : ''}`;
}

/**
 * The activities that may be named to a viewer on another member's profile and in recaps. A private activity (open to
 * people with its link) is named only to those who are in it: the people who run it, people with a
 * confirmed place (in the activity or one of its sessions), and the team members who manage activities.
 */
export function namedActivityWhere(viewer: { id: string; permissions?: readonly string[] } | null | undefined): Prisma.ActivityWhereInput {
  if (hasPermission(viewer?.permissions, 'activities.view')) return {};
  if (!viewer) return { visibility: 'PUBLIC' };
  const me = viewer.id;
  return {
    OR: [
      { visibility: 'PUBLIC' },
      { organiserUserId: me },
      { createdById: me },
      { coHostIds: { contains: `"${me}"` } },
      { participants: { some: { userId: me, status: 'APPROVED' } } },
      { sessions: { some: { registrations: { some: { userId: me, status: 'REGISTERED' } } } } },
    ],
  };
}
