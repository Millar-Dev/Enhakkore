import type { Prisma, PrismaClient } from '@prisma/client';
import { hasPermission } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';

/**
 * The website owner is an owner of every community, and can choose to be
 * invisible there: hidden from member and admin lists, with chat messages
 * shown as "Enhakkore". Their powers do not change. Invisible by default.
 * While invisible they cannot be found elsewhere either (ownersHiddenFrom below).
 */

const KEY = 'owner.visibleInCommunities';
let cache: { visible: boolean; owners: Set<string>; names: Map<string, string>; at: number } | null = null;

const sameName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

async function load() {
  if (cache && Date.now() - cache.at < 15_000) return cache;
  const [row, owners] = await Promise.all([
    prisma.platformSetting.findUnique({ where: { key: KEY } }),
    prisma.user.findMany({ where: { role: 'ADMIN', isDemo: false }, select: { id: true, name: true } }),
  ]);
  cache = { visible: row?.value === 'true', owners: new Set(owners.map((o) => o.id)), names: new Map(owners.map((o) => [o.id, sameName(o.name)])), at: Date.now() };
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

type Viewer = { id: string; permissions?: readonly string[] } | null | undefined;

/**
 * The invisible owner accounts this viewer may not find: in a search for people, by opening a profile,
 * by username or account id, or among the people of a page. Such an account answers exactly like one
 * that does not exist. The owner always finds themselves, and so does a member of Enhakkore's team who
 * may look up accounts (members.view), as in the Control Centre.
 *
 * What the owner writes keeps an author (chats, recaps, comments), and friendships, follows and private
 * chats they already have go on as before.
 */
export async function ownersHiddenFrom(viewer: Viewer): Promise<string[]> {
  if (hasPermission(viewer?.permissions, 'members.view')) return [];
  return [...(await hiddenOwnerIds())].filter((id) => id !== viewer?.id);
}

/** The same rule for one account. */
export async function ownerHiddenFrom(viewer: Viewer, userId: string): Promise<boolean> {
  return (await ownersHiddenFrom(viewer)).includes(userId);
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

/**
 * The organiser named on a new listing whose host gave no name of their own: the account's name, or
 * "Enhakkore" for an invisible website owner.
 */
export async function defaultHostName(userId: string, accountName: string): Promise<string> {
  return (await hiddenOwnerIds()).has(userId) ? OWNER_ALIAS.name : accountName;
}

/**
 * The organiser's name as a public page or list shows it. Listings published before defaultHostName may
 * hold an invisible owner's account name: it reads "Enhakkore". Any other name they chose is kept.
 * Synchronous: warm the state first, as for isHiddenOwner().
 */
export function listedHostName<T extends string | null | undefined>(hostId: string | null | undefined, name: T): T | string {
  return hostId && name && isHiddenOwner(hostId) && cache?.names.get(hostId) === sameName(name) ? OWNER_ALIAS.name : name;
}

/** Activities whose stored organiser name is the one listedHostName() shows, for a search by organiser. */
export async function listedHostNameWhere(): Promise<Prisma.ActivityWhereInput> {
  const ids = [...(await hiddenOwnerIds())];
  if (!ids.length) return {};
  const accounts = await prisma.user.findMany({ where: { id: { in: ids } }, select: { name: true } });
  return { OR: [{ organiserUserId: null }, { organiserUserId: { notIn: ids } }, { organiserName: { notIn: accounts.map((a) => a.name) } }] };
}

/** Express middleware that loads the owner's visibility before a route runs. */
export function warmOwnerPresence(_req: unknown, _res: unknown, next: (err?: unknown) => void) {
  load().then(() => next(), next);
}
