import { prisma } from '../lib/prisma';
import { REMOVED_PREFIX } from './heldPostFiles';

/**
 * How stored audit and sign-in records are shown to the team, without
 * changing what is stored (existing records are never rewritten).
 *
 *  - A deleted member's name, email address and IP address are not shown in
 *    the security centre or its CSV export: the line reads "Deleted member".
 *    What was done, when, and to what stays visible.
 *  - Moderator notes copied into older held-post audit lines are hidden once
 *    that post's content has been removed (90 days after its author deleted
 *    their account). New lines no longer copy notes at all.
 */

export const DELETED_MEMBER = 'Deleted member';

/** The ids, among these, of deleted accounts. */
async function deletedAccounts(ids: (string | null | undefined)[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const deleted = new Set<string>();
  for (let i = 0; i < unique.length; i += 500) {
    const rows = await prisma.user.findMany({ where: { id: { in: unique.slice(i, i + 500) }, status: 'DELETED' }, select: { id: true } });
    for (const row of rows) deleted.add(row.id);
  }
  return deleted;
}

/** Audit lines whose actor has deleted their account show "Deleted member" and no IP address. */
export async function maskDeletedActors<T extends { actorId: string | null; actorName: string | null; ip: string | null }>(rows: T[]): Promise<T[]> {
  const deleted = await deletedAccounts(rows.map((r) => r.actorId));
  if (!deleted.size) return rows;
  return rows.map((r) => (r.actorId && deleted.has(r.actorId) ? { ...r, actorName: DELETED_MEMBER, ip: null } : r));
}

/** Sign-in records of deleted accounts show "Deleted member" instead of the email, and no IP address or device. */
export async function maskDeletedSignIns<T extends { userId: string | null; email: string; ip: string | null; userAgent: string | null }>(rows: T[]): Promise<T[]> {
  const deleted = await deletedAccounts(rows.map((r) => r.userId));
  if (!deleted.size) return rows;
  return rows.map((r) => (r.userId && deleted.has(r.userId) ? { ...r, email: DELETED_MEMBER, ip: null, userAgent: null } : r));
}

export const NOTE_HIDDEN = 'Note hidden: the post’s content was removed';

/**
 * The ids, among these held posts, whose content has been removed, or whose
 * held-post record no longer exists (held posts are never deleted by the app;
 * if one is missing, hiding the copied note is the safer choice).
 */
export async function removedHolds(holdIds: (string | null)[]): Promise<Set<string>> {
  const unique = [...new Set(holdIds.filter((id): id is string => !!id))];
  if (!unique.length) return new Set();
  const rows = await prisma.moderationHold.findMany({ where: { id: { in: unique } }, select: { id: true, payload: true } });
  const kept = new Map(rows.map((r) => [r.id, r.payload]));
  return new Set(unique.filter((id) => !kept.has(id) || (kept.get(id) ?? '').startsWith(REMOVED_PREFIX)));
}

/** An older audit line's summary with its copied moderator note replaced. */
export function withoutCopiedNote(summary: string): string {
  return summary.replace(/\. Note: [\s\S]*$/, `. ${NOTE_HIDDEN}`);
}

/** An audit snapshot without its copied moderator note. */
export function snapshotWithoutNote(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || !('note' in snapshot)) return snapshot;
  const { note: _note, ...rest } = snapshot as Record<string, unknown>;
  return { ...rest, noteHidden: true };
}
