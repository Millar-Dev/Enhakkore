import { prisma } from '../lib/prisma';
import { ownerAccount } from './owner';
import { getSettings } from './settings';

/**
 * The Gaming Hub is communities-first: tournaments and leaderboards open
 * once the gaming communities together have the number of members set in
 * Settings → Gaming Hub (10,000 by default; 0 opens them now). The count is
 * real: distinct people with an active membership of any gaming community or
 * group, not counting the Enhakkore account. Cached for five minutes.
 */
let cache: { at: number; members: number } | null = null;

export async function gamingMembers() {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.members;
  const owner = await ownerAccount().catch(() => null);
  const rows = await prisma.communityMember.groupBy({
    by: ['userId'],
    where: { status: 'ACTIVE', community: { status: { in: ['PUBLISHED', 'RESTRICTED'] }, category: { kind: 'GAME' } }, ...(owner ? { userId: { not: owner } } : {}) },
  });
  cache = { at: Date.now(), members: rows.length };
  return rows.length;
}

export async function gamingUnlock() {
  const threshold = Math.max(0, Number((await getSettings()).gaming.competitionsUnlockMembers ?? 10000) || 0);
  const members = threshold > 0 ? await gamingMembers() : 0;
  return { members, threshold, unlocked: threshold === 0 || members >= threshold };
}

export function resetGamingMembersCache() { cache = null; }
