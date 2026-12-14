import bcrypt from 'bcryptjs';
import type { Community, CommunityMember } from '@prisma/client';
import { sha256 } from '../lib/crypto';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { removeFromConversation } from '../realtime/socket';
import { assertSpaceAdmits, communitySpaceHost } from './ageSafety';

/**
 * Community, group and study-group membership rules in one place, so every
 * route that lets someone in applies the same checks:
 *
 * - FREE: in at once. APPROVAL: a request (PENDING). PAID: a request the team
 *   approves (payments are off). PRIVATE: only with a valid invitation link or
 *   the group password.
 * - Removed (REMOVED, BANNED, or the older DECLINED + "REMOVED" marker) and
 *   declined people cannot let themselves back in. Only an authorised admin
 *   or the Enhakkore team can.
 * - A group inside a community never opens the community: joining or creating
 *   a group under a community that is not FREE needs an ACTIVE membership of
 *   that community first, and the community row is never forced to ACTIVE.
 * - Removing keeps the row as a REMOVED tombstone (so it sticks) and takes the
 *   person off the chat. Leaving keeps a mute that is still running.
 */

export type MemberRow = Pick<CommunityMember, 'status' | 'message' | 'role' | 'mutedUntil'> | null | undefined;
type JoinTarget = Pick<Community, 'id' | 'name' | 'accessType' | 'isDemo' | 'passwordHash'>;

/** Statuses (and the older marker) that mean the person was removed from the community. */
export function isRemoved(row: MemberRow): boolean {
  if (!row) return false;
  return row.status === 'REMOVED' || row.status === 'BANNED' || (row.status === 'DECLINED' && row.message === 'REMOVED');
}

/** Removed or declined: not allowed to let themselves in again. */
export function isBarred(row: MemberRow): boolean {
  return !!row && (isRemoved(row) || row.status === 'DECLINED');
}

function refuse(row: MemberRow, name: string): never {
  if (isRemoved(row)) throw new ApiError(403, `You were removed from ${name} and cannot rejoin.`, 'removed_member');
  throw new ApiError(403, `Your request to join ${name} was not accepted. Ask its admins to add you.`, 'declined_member');
}

export interface JoinOptions {
  password?: string;
  invite?: string;
  /** PAID communities: true turns a join into a membership request (PENDING); false refuses with a pointer to the request. */
  paidRequests?: boolean;
  /** The route's own not-found message, used for an age-category refusal so it matches a missing space. */
  unavailable?: string;
}

export interface JoinDecision {
  status: 'ACTIVE' | 'PENDING';
  via: 'PUBLIC' | 'INVITE' | 'PASSWORD' | 'REQUEST';
}

/**
 * The one decision on whether `userId` may join `community` on their own, and with which status.
 * Throws when they may not. A valid invitation is counted (atomically) only once every other check passed.
 */
export async function canJoin(community: JoinTarget, userId: string, options: JoinOptions = {}, existing?: MemberRow): Promise<JoinDecision> {
  if (community.isDemo) throw ApiError.conflict('This is an example (DEMO) community, so it cannot be joined.');
  const row = existing !== undefined ? existing : await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: community.id, userId } } });
  if (isBarred(row)) refuse(row, community.name);
  // Age safety: a member-created community, group or study group belongs to its creator's category
  // (single-category member space). Someone from the other category is refused exactly as if it
  // were not listed. Official, seeded and staff-created communities stay mixed-age.
  const ages = await prisma.community.findUnique({ where: { id: community.id }, select: { official: true, createdById: true } });
  await assertSpaceAdmits(ages ? await communitySpaceHost(ages) : null, userId, () => ApiError.notFound(options.unavailable ?? 'That community is not listed.'));
  switch (community.accessType) {
    case 'FREE':
      return { status: 'ACTIVE', via: 'PUBLIC' };
    case 'APPROVAL':
      return { status: 'PENDING', via: 'REQUEST' };
    case 'PAID':
      if (options.paidRequests === false) throw ApiError.badRequest('This is a paid community. Use the membership request on its page.');
      return { status: 'PENDING', via: 'REQUEST' };
    case 'PRIVATE': {
      if (options.invite) {
        const invite = await prisma.communityInvite.findUnique({ where: { tokenHash: sha256(options.invite) } });
        const valid = invite && invite.communityId === community.id && !invite.revokedAt && (!invite.expiresAt || invite.expiresAt > new Date()) && (invite.maxUses === null || invite.uses < invite.maxUses);
        if (!valid) throw ApiError.forbidden('This invitation link is no longer valid. Ask the group for a new one.');
        // Count the use atomically, so a limited link cannot be over-used.
        const used = await prisma.communityInvite.updateMany({ where: { id: invite!.id, ...(invite!.maxUses !== null ? { uses: { lt: invite!.maxUses } } : {}) }, data: { uses: { increment: 1 } } });
        if (used.count === 0) throw ApiError.forbidden('This invitation link has been used up. Ask the group for a new one.');
        return { status: 'ACTIVE', via: 'INVITE' };
      }
      if (options.password) {
        if (!community.passwordHash || !(await bcrypt.compare(options.password, community.passwordHash))) throw ApiError.forbidden('That password is not right.');
        return { status: 'ACTIVE', via: 'PASSWORD' };
      }
      throw new ApiError(403, 'This is a private group. Join with an invitation link or the group password.', 'private_group');
    }
    default:
      // Unknown access types are treated as closed.
      throw ApiError.forbidden('This community is not accepting new members.');
  }
}

/**
 * Before creating or joining a group inside a community: the person must already be an ACTIVE
 * member of the community, or the community must be FREE (then they are added to it, as joining
 * it directly would). Never reactivates a removed, declined or pending membership.
 * Returns true when it added them to the community.
 */
export async function ensureParentAccess(parentId: string, userId: string, autoJoinFree = true): Promise<boolean> {
  const parent = await prisma.community.findUnique({ where: { id: parentId } });
  if (!parent) throw ApiError.notFound('That community is not listed.');
  const row = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: parent.id, userId } } });
  if (row?.status === 'ACTIVE') return false;
  if (isBarred(row)) refuse(row, parent.name);
  if (parent.accessType !== 'FREE' || parent.isDemo || parent.status !== 'PUBLISHED') {
    throw new ApiError(403, `Join ${parent.name} first. Its groups are for its members.`, 'join_parent_first');
  }
  if (!autoJoinFree) return false;
  if (row?.status === 'PENDING') throw new ApiError(403, `Your request to join ${parent.name} is still waiting for an admin.`, 'join_parent_first');
  // FREE community: same as joining it. Only a missing or LEFT row becomes ACTIVE (a running mute is kept).
  await prisma.communityMember.upsert({
    where: { communityId_userId: { communityId: parent.id, userId } },
    create: { communityId: parent.id, userId, status: 'ACTIVE' },
    update: { status: 'ACTIVE', role: 'MEMBER', joinedAt: new Date(), message: null },
  });
  return true;
}

/** Sets a membership to ACTIVE/PENDING after canJoin said yes. Keeps a running mute; a returning leaver comes back as a plain member. */
export async function saveJoin(communityId: string, userId: string, status: 'ACTIVE' | 'PENDING', message: string | null = null) {
  return prisma.communityMember.upsert({
    where: { communityId_userId: { communityId, userId } },
    create: { communityId, userId, status, message },
    update: { status, message, joinedAt: new Date() },
  });
}

async function leaveChat(communityId: string, userId: string) {
  const conv = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'COMMUNITY', subjectId: communityId } } });
  if (!conv) return;
  await prisma.conversationMember.updateMany({ where: { conversationId: conv.id, userId, leftAt: null }, data: { leftAt: new Date() } });
  await removeFromConversation(conv.id, userId).catch(() => undefined);
}

/** Leaving keeps nothing but a running mute (as a LEFT row); otherwise the row goes. Removed/declined rows are kept. */
async function leaveOne(communityId: string, userId: string) {
  const row = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } } });
  if (!row || row.role === 'OWNER') return;
  if (isBarred(row)) return; // never erase a removal or a declined request
  const mutedNow = !!row.mutedUntil && row.mutedUntil.getTime() > Date.now();
  if (mutedNow) await prisma.communityMember.update({ where: { id: row.id }, data: { status: 'LEFT', role: 'MEMBER' } });
  else await prisma.communityMember.delete({ where: { id: row.id } });
  await leaveChat(communityId, userId);
}

/** The person leaves a community (and, for a main community, its groups). */
export async function leaveCommunity(community: Pick<Community, 'id' | 'parentId'>, userId: string) {
  await leaveOne(community.id, userId);
  if (!community.parentId) {
    const groups = await prisma.communityMember.findMany({ where: { userId, community: { parentId: community.id } }, select: { communityId: true } });
    for (const g of groups) await leaveOne(g.communityId, userId);
  }
}

/** Ends sub-group memberships of someone who is no longer in a main community: rows go LEFT (role cleared) and off each chat. */
async function endSubGroups(communityId: string, userId: string) {
  const groups = await prisma.communityMember.findMany({ where: { userId, status: { in: ['ACTIVE', 'PENDING'] }, role: { not: 'OWNER' }, community: { parentId: communityId } }, select: { id: true, communityId: true } });
  for (const g of groups) {
    await prisma.communityMember.update({ where: { id: g.id }, data: { status: 'LEFT', role: 'MEMBER' } });
    await leaveChat(g.communityId, userId);
  }
}

/**
 * Removes someone for good: the row stays as REMOVED (so no join path lets them back in), and
 * they are taken off the chat at once. Removed from a main community, they also leave its groups.
 * The owner account is never removed.
 */
export async function removeMember(community: Pick<Community, 'id' | 'parentId'>, userId: string) {
  const row = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: community.id, userId } } });
  if (row?.role === 'OWNER') throw ApiError.forbidden('The owner account cannot be removed.');
  await prisma.communityMember.upsert({
    where: { communityId_userId: { communityId: community.id, userId } },
    create: { communityId: community.id, userId, status: 'REMOVED', role: 'MEMBER', message: 'REMOVED' },
    update: { status: 'REMOVED', role: 'MEMBER', message: 'REMOVED' },
  });
  await leaveChat(community.id, userId);
  if (!community.parentId) await endSubGroups(community.id, userId);
}

/**
 * The team declines someone (a request, or an ACTIVE member). Declining a member has the same
 * effect as removing them: any role they held is cleared, they leave the chat and its live channel
 * at once and, for a main community, its groups. The row stays DECLINED (an earlier removal marker
 * is kept), so they cannot let themselves back in. Returns false when the row was already DECLINED
 * or does not exist. The owner account is never declined.
 */
export async function declineMember(community: Pick<Community, 'id' | 'parentId'>, userId: string): Promise<boolean> {
  const row = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: community.id, userId } } });
  if (!row || row.status === 'DECLINED') return false;
  if (row.role === 'OWNER') throw ApiError.forbidden('The owner account cannot be declined.');
  const changed = await prisma.communityMember.updateMany({ where: { id: row.id, status: { not: 'DECLINED' } }, data: { status: 'DECLINED', role: 'MEMBER' } });
  if (!changed.count) return false;
  await leaveChat(community.id, userId);
  if (!community.parentId) await endSubGroups(community.id, userId);
  return true;
}

/** The role someone holds in a community, only while their membership is ACTIVE (else null): for every actor-permission check. */
export async function activeRoleIn(communityId: string, userId: string): Promise<string | null> {
  const row = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId, userId } }, select: { status: true, role: true } });
  return row?.status === 'ACTIVE' ? row.role : null;
}
