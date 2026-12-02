import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';

/**
 * The website owner is an owner of every community, and can choose to be
 * invisible there: hidden from member and admin lists, with chat messages
 * shown as "Enhakkore". Their powers do not change. Invisible by default.
 */

const KEY = 'owner.visibleInCommunities';
let cache: { visible: boolean; owners: Set<string>; at: number } | null = null;

async function load() {
  if (cache && Date.now() - cache.at < 15_000) return cache;
  const [row, owners] = await Promise.all([
    prisma.platformSetting.findUnique({ where: { key: KEY } }),
    prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } }),
  ]);
  cache = { visible: row?.value === 'true', owners: new Set(owners.map((o) => o.id)), at: Date.now() };
  return cache;
}

export async function ownerVisible(): Promise<boolean> {
  return (await load()).visible;
}

export async function setOwnerVisible(visible: boolean) {
  await prisma.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: String(visible) }, update: { value: String(visible) } });
  cache = null;
}

/** Owner accounts to keep out of lists right now (empty while the owner chooses to be visible). */
export async function hiddenOwnerIds(): Promise<Set<string>> {
  const state = await load();
  return state.visible ? new Set() : state.owners;
}

export const OWNER_ALIAS = { name: 'Enhakkore', avatarUrl: '/brand/refined/enhakkore-icon-192.png' };

/**
 * Makes every real owner account the owner of every community (not member-made groups).
 * Anyone else marked owner of a community becomes one of its admins.
 */
export async function ensureOwnerEverywhere(db: PrismaClient = prisma) {
  const owners = await db.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true } });
  if (!owners.length) return 0;
  const communities = await db.community.findMany({ where: { kind: 'COMMUNITY' }, select: { id: true } });
  const ownerIds = owners.map((o) => o.id);
  let changed = 0;
  for (const c of communities) {
    await db.communityMember.updateMany({ where: { communityId: c.id, role: 'OWNER', userId: { notIn: ownerIds } }, data: { role: 'ADMIN' } });
    for (const o of owners) {
      const r = await db.communityMember.upsert({ where: { communityId_userId: { communityId: c.id, userId: o.id } }, create: { communityId: c.id, userId: o.id, role: 'OWNER', status: 'ACTIVE' }, update: { role: 'OWNER', status: 'ACTIVE' } });
      if (r) changed++;
    }
  }
  return changed;
}

/** Synchronous check against the last loaded state (warm it with hiddenOwnerIds() first). */
export function isHiddenOwner(userId: string): boolean {
  return !!cache && !cache.visible && cache.owners.has(userId);
}

/** Express middleware that loads the owner's visibility before a route runs. */
export function warmOwnerPresence(_req: unknown, _res: unknown, next: (err?: unknown) => void) {
  load().then(() => next(), next);
}
