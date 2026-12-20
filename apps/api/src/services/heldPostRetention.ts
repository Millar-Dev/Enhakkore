import { prisma } from '../lib/prisma';
import { auditRow } from './audit';
import { HOLD_AUDIT_ENTITY, parse, type HeldMatch } from './contentScreening';
import { REMOVED_PREFIX, filesOfHeldPost, processFiles, validPendingFile, type FileCleanupResult, type HeldPostFile } from './heldPostFiles';
import { cleanModeratorNote } from './moderatorNotes';
import { scheduler } from './quietScheduler';

/**
 * Held posts of deleted accounts (abusive-word moderation).
 *
 * When a member deletes their account:
 *  - Their held posts that are still waiting are withdrawn at once by the
 *    system (reason ACCOUNT_DELETED). Nothing is ever published, and the
 *    posts leave the review queue. One audit line each.
 *  - Every held post they had (waiting, approved, rejected or withdrawn) keeps
 *    its content for up to 90 days after the deletion, for safety follow-up.
 *  - After 90 days the content is removed from the held copy: the submitted
 *    text, photos, links and rating, the exact words found and where they
 *    were, and the device key. One audit line each, with no content in it.
 *  - At the same time, the photos and videos the post carried are deleted
 *    from storage when they are certainly that member's own upload and
 *    nothing else uses them (heldPostFiles). A file storage could not delete
 *    stays listed on the row (identifiers only) and is tried again on later
 *    runs; the text is removed on time whatever storage does.
 *
 * At the same time, the moderator's note (if any) is cleaned: passages copied
 * from the post, email addresses, phone numbers and links are replaced by
 * markers; the moderator's own words stay (moderatorNotes).
 *
 * What stays on the held row: what kind of post it was, where it was posted,
 * its status, dates, the moderator's decision, reason and cleaned note, which listed
 * words (library terms) and categories matched, and the link to the published
 * post if it was approved. The published post itself follows the existing
 * rule for deleted members (it stays, shown as "Deleted member"). Rows are
 * never deleted, and audit lines are never changed.
 *
 * Every step only acts on what has not been done yet, so running it again,
 * or twice at once, changes nothing further.
 */

export const DELETED_ACCOUNT_RETENTION_DAYS = 90;
const RETENTION_MS = DELETED_ACCOUNT_RETENTION_DAYS * 86_400_000;

/** Why a waiting held post was withdrawn by the system. */
export const ACCOUNT_DELETED_REASON = 'ACCOUNT_DELETED';
/** What a held post's payload becomes once its content is removed. */
export const REMOVED_PAYLOAD = JSON.stringify({ removed: 'account_deleted' });
/** The payload's beginning while some of its files still wait to be deleted. */
const PENDING_PREFIX = '{"removed":"account_deleted","pendingFiles":';

/** The removed-content marker, listing any files still to delete (identifiers only). */
function removedPayload(files: HeldPostFile[]): string {
  return files.length ? JSON.stringify({ removed: 'account_deleted', pendingFiles: files }) : REMOVED_PAYLOAD;
}

export function heldContentRemoved(payload: string): boolean {
  return payload.startsWith(REMOVED_PREFIX);
}

/** Withdraws a deleted member's waiting held posts. Returns how many this call withdrew. */
export async function withdrawHeldPostsOfDeletedAccount(authorId: string, at = new Date()): Promise<number> {
  const waiting = await prisma.moderationHold.findMany({ where: { authorId, status: 'PENDING' }, select: { id: true } });
  let withdrawn = 0;
  for (const { id } of waiting) {
    const done = await prisma.$transaction(async (tx) => {
      const changed = await tx.moderationHold.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'WITHDRAWN', reason: ACCOUNT_DELETED_REASON, decidedAt: at, decidedById: null },
      });
      if (changed.count !== 1) return false;
      await tx.auditLog.create({
        data: auditRow(null, {
          action: 'withdraw',
          entityType: HOLD_AUDIT_ENTITY,
          entityId: id,
          summary: 'Held post withdrawn: the author deleted their account. Nothing was published.',
          before: { status: 'PENDING' },
          after: { status: 'WITHDRAWN', reason: ACCOUNT_DELETED_REASON },
        }),
      });
      return true;
    });
    if (done) withdrawn += 1;
  }
  return withdrawn;
}

/** When the account was deleted: its deletion audit line, or (for older deletions without one) its last update. */
async function deletedAt(userId: string, updatedAt: Date): Promise<Date> {
  const line = await prisma.auditLog.findFirst({ where: { entityType: 'User', entityId: userId, action: 'ACCOUNT_DELETED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  return line?.createdAt ?? updatedAt;
}

/** Removes one held post's content. Returns false when it was already removed. */
async function removeContent(holdId: string): Promise<boolean> {
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId }, select: { payload: true, matches: true, authorId: true, note: true } });
  if (!hold || heldContentRemoved(hold.payload)) return false;
  // The moderator's note keeps their own words, without text copied from the post or contact details (needs the content, so before it goes).
  const note = cleanModeratorNote(hold.note, hold.payload);
  const noteCleaned = note !== hold.note;
  // Keep which listed words and categories matched (moderation records); drop the author's own text and positions.
  const matches = parse<HeldMatch[]>(hold.matches, []).map((m) => ({ field: m.field, termId: m.termId, term: m.term, category: m.category }));
  // The files to delete are noted before the content (and with it their addresses) goes.
  const files = filesOfHeldPost(hold.payload, hold.authorId);
  return prisma.$transaction(async (tx) => {
    const changed = await tx.moderationHold.updateMany({
      where: { id: holdId, note: hold.note, NOT: { payload: { startsWith: REMOVED_PREFIX } } },
      data: { payload: removedPayload(files), matches: JSON.stringify(matches), clientKey: null, ...(noteCleaned ? { note } : {}) },
    });
    if (changed.count !== 1) return false;
    await tx.auditLog.create({
      data: auditRow(null, {
        action: 'redact',
        entityType: HOLD_AUDIT_ENTITY,
        entityId: holdId,
        summary: `Held post content removed: the author deleted their account more than ${DELETED_ACCOUNT_RETENTION_DAYS} days ago.`,
        before: { content: 'kept' },
        after: { content: 'removed', ...(files.length ? { filesToDelete: files.length } : {}), ...(noteCleaned ? { moderatorNote: 'cleaned' } : {}) },
      }),
    });
    return true;
  });
}

/**
 * Deletes the files a removed held post still lists, then updates the list:
 * what was deleted (or found already gone) and what is kept because something
 * else uses it leave the list; what storage could not delete stays for the
 * next run. One audit line with counts only, written by whichever run changed
 * the list (a run that finds the list already changed writes nothing).
 * Returns null when the post has no files waiting.
 */
export async function cleanUpHeldPostFiles(holdId: string): Promise<FileCleanupResult | null> {
  const hold = await prisma.moderationHold.findUnique({ where: { id: holdId }, select: { payload: true, authorId: true } });
  if (!hold || !hold.payload.startsWith(PENDING_PREFIX)) return null;
  const listed = parse<{ pendingFiles?: unknown[] }>(hold.payload, {}).pendingFiles ?? [];
  // Only well-formed entries for this author's own member uploads are acted on; anything else is dropped, never deleted.
  const files = listed.filter((f): f is HeldPostFile => validPendingFile(f, hold.authorId));
  const result = await processFiles(files);
  const { left, ...counts } = result;
  if (left.length === listed.length && counts.removed === 0 && counts.keptInUse === 0) return counts; // nothing changed: try again next run
  await prisma.$transaction(async (tx) => {
    const changed = await tx.moderationHold.updateMany({ where: { id: holdId, payload: hold.payload }, data: { payload: removedPayload(left) } });
    if (changed.count !== 1) return;
    await tx.auditLog.create({
      data: auditRow(null, {
        action: 'redact_files',
        entityType: HOLD_AUDIT_ENTITY,
        entityId: holdId,
        summary: `Held post files of a deleted account: ${counts.removed} deleted, ${counts.keptInUse} kept because they are in use, ${counts.waiting} waiting to be tried again.`,
        after: { filesDeleted: counts.removed, filesKeptInUse: counts.keptInUse, filesWaiting: counts.waiting },
      }),
    });
  });
  return counts;
}

/**
 * The retention step for every deleted account that still has held content:
 * withdraws anything still waiting (also catching deletions made before this
 * existed, or a withdrawal that failed at the time), and removes the content
 * of held posts whose author was deleted 90 or more days ago.
 */
export async function applyDeletedAccountRetention(now = new Date()): Promise<{ withdrawn: number; removed: number }> {
  const authors = await prisma.moderationHold.groupBy({ by: ['authorId'], where: { NOT: { payload: { startsWith: REMOVED_PREFIX } } } });
  const deleted = authors.length
    ? await prisma.user.findMany({ where: { id: { in: authors.map((a) => a.authorId) }, status: 'DELETED' }, select: { id: true, updatedAt: true } })
    : [];
  let withdrawn = 0;
  let removed = 0;
  for (const user of deleted) {
    withdrawn += await withdrawHeldPostsOfDeletedAccount(user.id, now);
    if (now.getTime() - (await deletedAt(user.id, user.updatedAt)).getTime() < RETENTION_MS) continue;
    const holds = await prisma.moderationHold.findMany({ where: { authorId: user.id, NOT: { payload: { startsWith: REMOVED_PREFIX } } }, select: { id: true } });
    for (const { id } of holds) if (await removeContent(id)) removed += 1;
  }
  // Files: those just listed, and those an earlier run could not delete.
  const waiting = await prisma.moderationHold.findMany({ where: { payload: { startsWith: PENDING_PREFIX } }, select: { id: true } });
  for (const { id } of waiting) {
    try {
      await cleanUpHeldPostFiles(id);
    } catch {
      console.warn('[held-post-retention] Files of a held post could not be processed this time; they will be tried again.');
    }
  }
  return { withdrawn, removed };
}

let started = false;
/**
 * A background job: it runs while people are using Enhakkore and at the
 * scheduler's existing quiet-time safety run, never on a timer of its own, so
 * it does not keep the database awake. Being a few hours late on a 90-day
 * limit does not matter.
 */
export function startHeldPostRetention(intervalMs = 6 * 3600_000) {
  if (started) return;
  started = true;
  scheduler.register({ name: 'held-post-retention', everyMs: intervalMs, run: () => applyDeletedAccountRetention() });
}
