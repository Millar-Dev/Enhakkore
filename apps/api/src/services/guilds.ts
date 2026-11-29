import type { GamingGroup, GamingGroupMember, Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { addToSubjectChat } from './subjectChat';
import { removeFromConversation } from '../realtime/socket';

type Tx = Prisma.TransactionClient;

/**
 * Guild and squad membership, in one place, so every route applies the same
 * rules:
 *
 *  - roles: OWNER is the Guild Leader, CAPTAIN is an Elder, MEMBER;
 *  - Elders of a verified guild can only do what the Leader allowed;
 *  - a member is in at most one verified guild per game: joining another
 *    guild of the same game is a transfer, done in one transaction;
 *  - leaving, removal and transfer keep the membership row as history,
 *    take away the guild from the member's card, and end their access to
 *    the guild chat (they keep a read-only history up to that moment).
 */

export const ELDER_PERMISSIONS = ['REQUESTS', 'MEMBERS', 'COMPETITIONS', 'INVITE'] as const;
export type ElderPermission = (typeof ELDER_PERMISSIONS)[number];
export const ELDER_PERMISSION_LABELS: Record<ElderPermission, string> = {
  REQUESTS: 'Accept or decline join requests',
  MEMBERS: 'Remove members',
  COMPETITIONS: 'Challenge guilds, pick players and report results',
  INVITE: 'Invite players',
};

export const ROLE_LABEL = (group: Pick<GamingGroup, 'kind' | 'verification'>, role: string) =>
  group.kind === 'GUILD' ? ({ OWNER: 'Guild Leader', CAPTAIN: 'Elder', MEMBER: 'Member' } as Record<string, string>)[role] ?? role : ({ OWNER: 'Owner', CAPTAIN: 'Captain', MEMBER: 'Member' } as Record<string, string>)[role] ?? role;

export const parseList = (value: string | null | undefined): string[] => {
  try {
    const parsed = JSON.parse(value ?? '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

/** The in-game guild ID, compared without spaces, dashes or case. */
export const normaliseGuildId = (id: string) => id.replace(/[\s\-_.]/g, '').toUpperCase();
export const guildKeyOf = (gameId: string, gameGuildId: string) => `${gameId}:${normaliseGuildId(gameGuildId)}`;

const isVerifiedGuild = (group: Pick<GamingGroup, 'verification' | 'gameId'>) => group.verification === 'VERIFIED' && !!group.gameId;

/**
 * May this member do `permission` for the group? Leaders always; Elders of a
 * verified guild only with that permission; captains of ordinary squads and
 * teams as before (all of it).
 */
export async function authority(group: GamingGroup, userId: string, permission: ElderPermission | 'LEADER') {
  const me = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId } } });
  if (!me || me.status !== 'ACTIVE') return null;
  if (me.role === 'OWNER') return me;
  if (permission === 'LEADER' || me.role !== 'CAPTAIN') return null;
  if (!isVerifiedGuild(group)) return me;
  return parseList(me.permissions).includes(permission) ? me : null;
}

export async function requireAuthority(group: GamingGroup, userId: string, permission: ElderPermission | 'LEADER') {
  const me = await authority(group, userId, permission);
  if (!me) {
    throw ApiError.forbidden(
      permission === 'LEADER'
        ? group.kind === 'GUILD' ? 'Only the Guild Leader can do that.' : 'Only the owner can do that.'
        : group.kind === 'GUILD' ? 'Only the Guild Leader, or an Elder they allowed, can do that.' : 'Only the owner or a captain can do that.',
    );
  }
  return me;
}

async function chatOf(tx: Tx, groupId: string) {
  return tx.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'GAMING_GROUP', subjectId: groupId } } });
}

export async function logEvent(tx: Tx, groupId: string, userId: string, action: string, byId?: string | null, note?: string | null) {
  await tx.gamingMembershipEvent.create({ data: { groupId, userId, action, byId: byId ?? null, note: note ?? null } });
}

/** Ends someone's membership but keeps it as history; their chat becomes read-only history. */
async function end(tx: Tx, member: GamingGroupMember, status: 'LEFT' | 'REMOVED' | 'TRANSFERRED' | 'DECLINED', byId: string | null, note?: string) {
  const at = new Date();
  await tx.gamingGroupMember.update({ where: { id: member.id }, data: { status, leftAt: status === 'DECLINED' ? null : at, activeGameKey: null, role: 'MEMBER', permissions: '[]' } });
  if (status !== 'DECLINED') {
    const chat = await chatOf(tx, member.groupId);
    if (chat) await tx.conversationMember.updateMany({ where: { conversationId: chat.id, userId: member.userId, leftAt: null }, data: { leftAt: at } });
  }
  await logEvent(tx, member.groupId, member.userId, status === 'TRANSFERRED' ? 'TRANSFERRED_OUT' : status, byId, note);
}

export interface ActivateResult {
  chatId: string | null;
  transferredFrom: { id: string; name: string; slug: string; ownerId: string } | null;
}

/**
 * Makes `userId` an active member. For a verified guild this enforces one
 * active guild per game: an active membership elsewhere in the same game is
 * ended as a transfer (only when `allowTransfer`), and other open requests
 * for that game are closed. A Guild Leader must hand over leadership first.
 */
export async function activate(group: GamingGroup, userId: string, opts: { byId: string | null; allowTransfer: boolean; event?: string; requirePending?: boolean }): Promise<ActivateResult> {
  const verified = isVerifiedGuild(group);
  let transferredFrom: ActivateResult['transferredFrom'] = null;
  try {
    await prisma.$transaction(async (tx) => {
      // One membership change per player at a time: every transaction first takes the player's own row,
      // so two guilds accepting at once wait for each other instead of deadlocking.
      await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } });
      if (opts.requirePending) {
        // Accepting a request: claim it first, so two answers (or two guilds) cannot both act on it.
        const claimed = await tx.gamingGroupMember.updateMany({ where: { groupId: group.id, userId, status: 'PENDING' }, data: { status: 'ACCEPTING' } });
        if (claimed.count === 0) throw ApiError.conflict('This request has already been answered, or the player joined another guild.', 'already_answered');
      }
      if (verified) {
        const current = await tx.gamingGroupMember.findFirst({
          where: { userId, status: 'ACTIVE', groupId: { not: group.id }, group: { gameId: group.gameId, verification: 'VERIFIED' } },
          include: { group: { select: { id: true, name: true, slug: true, ownerId: true } } },
        });
        if (current) {
          if (current.role === 'OWNER') throw ApiError.conflict(`You lead ${current.group.name}. Hand the leadership to someone else before moving to another guild.`, 'leader_cannot_transfer');
          if (!opts.allowTransfer) throw new ApiError(409, `You are in ${current.group.name}. Joining this guild moves you out of it.`, 'transfer_needed', { from: current.group.name });
          await end(tx, current, 'TRANSFERRED', opts.byId, `Moved to ${group.name}`);
          transferredFrom = current.group;
        }
        // Other requests to guilds of this game are closed.
        const open = await tx.gamingGroupMember.findMany({ where: { userId, status: 'PENDING', groupId: { not: group.id }, group: { gameId: group.gameId, verification: 'VERIFIED' } } });
        for (const row of open) {
          await tx.gamingGroupMember.update({ where: { id: row.id }, data: { status: 'DECLINED' } });
          await logEvent(tx, row.groupId, userId, 'WITHDRAWN', opts.byId, `Joined ${group.name}`);
        }
      }
      const data = { status: 'ACTIVE', joinedAt: new Date(), leftAt: null, activeGameKey: verified ? `${userId}:${group.gameId}` : null };
      await tx.gamingGroupMember.upsert({ where: { groupId_userId: { groupId: group.id, userId } }, create: { groupId: group.id, userId, ...data }, update: data });
      await logEvent(tx, group.id, userId, transferredFrom ? 'TRANSFERRED_IN' : opts.event ?? 'JOINED', opts.byId);
      const chat = await chatOf(tx, group.id);
      if (chat) await tx.conversationMember.updateMany({ where: { conversationId: chat.id, userId }, data: { leftAt: null } });
    });
  } catch (error) {
    // Two guilds accepting the same player at the same moment: the second one loses.
    if ((error as { code?: string }).code === 'P2002') throw ApiError.conflict('This player has just joined another guild for this game.', 'already_in_guild');
    // A database deadlock between two simultaneous answers: the other one won.
    if (/deadlock|40P01|P2034/i.test(String((error as { code?: string; message?: string }).code ?? '') + String((error as Error).message ?? ''))) throw ApiError.conflict('Someone answered at the same moment. Reload and check.', 'already_answered');
    throw error;
  }
  if (transferredFrom) await dropLive((transferredFrom as { id: string }).id, userId);
  const chatId = await addToSubjectChat({ subjectType: 'GAMING_GROUP', subjectId: group.id }, group.name, userId, group.status === 'ACTIVE');
  return { chatId, transferredFrom };
}

export async function endMembership(group: GamingGroup, userId: string, status: 'LEFT' | 'REMOVED' | 'DECLINED', byId: string | null, note?: string) {
  await prisma.$transaction(async (tx) => {
    const member = await tx.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId } } });
    if (!member) throw ApiError.notFound('Not a member.');
    await end(tx, member, status, byId, note);
  });
  await dropLive(group.id, userId);
}

/** Their open chat window stops receiving new messages straight away. */
async function dropLive(groupId: string, userId: string) {
  const chat = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'GAMING_GROUP', subjectId: groupId } } });
  if (chat) await removeFromConversation(chat.id, userId).catch(() => undefined);
}

/** The verified guild a member is in for a game, for their card (read fresh every time). */
export async function currentGuild(userId: string, gameId: string) {
  const row = await prisma.gamingGroupMember.findFirst({
    where: { userId, status: 'ACTIVE', group: { gameId, verification: 'VERIFIED', status: 'ACTIVE' } },
    include: { group: { select: { name: true, slug: true, logoUrl: true, kind: true, verification: true } } },
  });
  return row ? { name: row.group.name, slug: row.group.slug, logoUrl: row.group.logoUrl, role: row.role, roleLabel: ROLE_LABEL(row.group, row.role) } : null;
}
