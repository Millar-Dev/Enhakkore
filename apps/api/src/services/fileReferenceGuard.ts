import { Prisma } from '@prisma/client';
import { ApiError } from '../lib/http';
import { isSealed, tryDecryptText } from '../lib/crypto';
import { REMOVED_PREFIX, cleanupFilesOf, uploadsMentioned } from './heldPostFiles';

/**
 * No new uses of files that are waiting to be deleted (abusive-word moderation).
 *
 * When a member deletes their account, the photos and files of their held
 * posts are deleted 90 days later, unless something else in the database uses
 * them (heldPostFiles: every table is searched right before each deletion).
 * That search takes a few seconds; a record saved during it into a table that
 * was already searched would be missed, and the file deleted under it.
 *
 * This guard closes that gap. From the moment the account is deleted, no
 * database write may add a new use of one of those files: a new record that
 * mentions it, or an update that puts it into a record that did not already
 * mention it. Such a write is refused with a clear message and nothing is
 * saved. So by the time the files are checked (90 days later) every record
 * that uses one was saved long before, and the search sees it.
 *
 * What it does not touch:
 *  - files of members who have not deleted their account (ordinary uploads,
 *    chat attachments, media), and a deleted member's files that were never
 *    in one of their held posts;
 *  - records that already mention the file: they can still be updated, as
 *    long as the update does not add the file anywhere new;
 *  - the audit trail, sign-in history and stored-file copies (never counted
 *    as a use), and the cleanup's own list of files waiting for deletion.
 *
 * Applied to every model through a Prisma query extension (lib/prisma), so a
 * new table or route is covered without a change here. Inside an interactive
 * transaction its checks read through that same transaction. Encrypted
 * private-message text is read decrypted, in memory only, so forwarding one of
 * these files into a private chat is refused too.
 */

/** What a member sees when a write is refused. */
export const FILE_UNAVAILABLE_MESSAGE = 'This photo or file is no longer available, so it can’t be added here.';
export const FILE_UNAVAILABLE_CODE = 'file_unavailable';

function refused(): ApiError {
  return ApiError.unprocessable(FILE_UNAVAILABLE_MESSAGE, FILE_UNAVAILABLE_CODE);
}

/** Tables a file mention there never counts as a use (as in heldPostFiles.fileInUse). */
const NOT_A_USE = new Set(['AuditLog', 'LoginEvent', 'StoredFile']);

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert']);

/** Asset id → owner (the uploader's account id), for every member upload a value mentions. */
type Found = Map<string, string>;

function collect(value: unknown, into: Found, depth = 0) {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    // Private-message text is encrypted: read decrypted, in memory only. A value
    // that cannot be decrypted is not refused here; the cleanup keeps every
    // file waiting while any message is unreadable.
    for (const [assetId, owner] of uploadsMentioned(value).found) into.set(assetId, owner);
  } else if (Array.isArray(value)) {
    for (const item of value) collect(item, into, depth + 1);
  } else if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const item of Object.values(value)) collect(item, into, depth + 1);
  }
}

interface ModelInfo {
  delegate: string;
  scalars: Set<string>;
  text: string[];
}
let modelInfo: Map<string, ModelInfo> | null = null;
function infoOf(model: string): ModelInfo | null {
  if (!modelInfo) {
    modelInfo = new Map(
      Prisma.dmmf.datamodel.models.map((m) => [
        m.name,
        {
          delegate: m.name.charAt(0).toLowerCase() + m.name.slice(1),
          scalars: new Set(m.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map((f) => f.name)),
          text: m.fields.filter((f) => f.kind === 'scalar' && f.type === 'String' && !f.isList).map((f) => f.name),
        },
      ]),
    );
  }
  return modelInfo.get(model) ?? null;
}

/** The cleanup's own marker on a held post (it lists files waiting for deletion; never a use). */
function cleanupMarker(model: string, field: string, value: unknown): boolean {
  if (model !== 'ModerationHold' || field !== 'payload') return false;
  const text = value && typeof value === 'object' && 'set' in value ? (value as { set: unknown }).set : value;
  return typeof text === 'string' && text.startsWith(REMOVED_PREFIX);
}

/** Mentions in a create's data: every one is a new use. */
function collectCreate(model: string, data: unknown, into: Found) {
  for (const row of Array.isArray(data) ? data : [data]) {
    if (!row || typeof row !== 'object') continue;
    for (const [field, value] of Object.entries(row)) {
      if (!cleanupMarker(model, field, value)) collect(value, into);
    }
  }
}

/**
 * Mentions in an update's data. Those written into the record's own columns
 * (`row`) are allowed when the record already mentions the file; those in
 * nested writes to other records (`nested`) are always new uses.
 */
function collectUpdate(model: string, info: ModelInfo, data: unknown, row: Found, nested: Found) {
  if (!data || typeof data !== 'object') return;
  for (const [field, value] of Object.entries(data)) {
    if (cleanupMarker(model, field, value)) continue;
    collect(value, info.scalars.has(field) ? row : nested);
  }
}

type Reader = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Of these mentions, the files that belong to a deleted account and are in
 * one of that account's held posts (still carried by its content, or listed
 * as waiting for deletion): exactly the files the cleanup will delete.
 */
async function protectedFiles(found: Found, db: Reader): Promise<Set<string>> {
  const owners = [...new Set(found.values())];
  const deleted: Array<{ id: string }> = await db.user.findMany({ where: { id: { in: owners }, status: 'DELETED' }, select: { id: true } });
  if (!deleted.length) return new Set();
  const deletedIds = new Set(deleted.map((u) => u.id));
  const candidates = [...found].filter(([, owner]) => deletedIds.has(owner)).map(([assetId]) => assetId);
  const holds: Array<{ authorId: string; payload: string }> = await db.moderationHold.findMany({
    where: { authorId: { in: [...deletedIds] }, OR: candidates.map((assetId) => ({ payload: { contains: assetId } })) },
    select: { authorId: true, payload: true },
  });
  const waiting = new Set(holds.flatMap((h) => cleanupFilesOf(h.payload, h.authorId)));
  return new Set(candidates.filter((assetId) => waiting.has(assetId)));
}

/** A filter: the record mentions this file in any of its text columns. */
function mentionsFile(info: ModelInfo, assetId: string) {
  return { OR: info.text.map((field) => ({ [field]: { contains: assetId } })) };
}

function withAll(where: unknown, extra: unknown[]) {
  return { ...((where as object) ?? {}), AND: [...([] as unknown[]).concat((where as { AND?: unknown } | undefined)?.AND ?? []), ...extra] };
}

function recordMentionsAll(record: Record<string, unknown>, files: string[]): boolean {
  const texts = Object.values(record)
    .filter((v): v is string => typeof v === 'string')
    .map((v) => (isSealed(v) ? `${v}\n${tryDecryptText(v) ?? ''}` : v));
  return files.every((assetId) => texts.some((t) => t.includes(assetId)));
}

function notFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

export interface GuardCall {
  model: string;
  operation: string;
  args: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  query: (args: any) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Reads for the checks: the write's own transaction when it is in one. */
  db: Reader;
}

/** Runs one write, refusing it when it would add a new use of a file waiting to be deleted. */
export async function guardWrite({ model, operation, args, query, db }: GuardCall): Promise<unknown> {
  if (!WRITES.has(operation) || NOT_A_USE.has(model)) return query(args);
  const info = infoOf(model);
  if (!info) return query(args);

  const fresh: Found = new Map(); // new uses wherever they land
  const inRow: Found = new Map(); // written into the updated record's own columns
  const ifCreated: Found = new Map(); // an upsert's create branch
  if (operation.startsWith('create')) collectCreate(model, args.data, fresh);
  else if (operation === 'upsert') {
    collectCreate(model, args.create, ifCreated);
    collectUpdate(model, info, args.update, inRow, fresh);
  } else collectUpdate(model, info, args.data, inRow, fresh);
  if (!fresh.size && !inRow.size && !ifCreated.size) return query(args);

  const guarded = await protectedFiles(new Map([...fresh, ...inRow, ...ifCreated]), db);
  if (!guarded.size) return query(args);

  const table = db[info.delegate];
  const select = Object.fromEntries(info.text.map((f) => [f, true]));
  const rowFiles = [...inRow.keys()].filter((a) => guarded.has(a));

  if (operation === 'upsert') {
    const existing = await table.findUnique({ where: args.where, select });
    if (!existing) {
      // No record yet: the create branch runs, and everything it carries is new.
      if ([...ifCreated.keys()].some((a) => guarded.has(a))) throw refused();
      return query(args);
    }
    if ([...fresh.keys()].some((a) => guarded.has(a))) throw refused();
    if (rowFiles.length && !recordMentionsAll(existing, rowFiles)) throw refused();
    return query(args);
  }

  if ([...fresh.keys()].some((a) => guarded.has(a))) throw refused();

  if (operation === 'update') {
    const existing = await table.findUnique({ where: args.where, select });
    if (!existing) return query(args); // no such record: the update fails as it always did
    if (!recordMentionsAll(existing, rowFiles)) throw refused();
    // Only applies while the record still mentions the files (atomic with the write).
    try {
      return await query({ ...args, where: withAll(args.where, rowFiles.map((a) => mentionsFile(info, a))) });
    } catch (error) {
      if (notFound(error)) throw refused();
      throw error;
    }
  }

  // updateMany / updateManyAndReturn: every matching record must already mention the files.
  // (Counted as all matching minus those mentioning every file: a NOT filter would skip rows with empty columns.)
  const [matching, mentioning] = await Promise.all([
    table.count({ where: args.where ?? {} }),
    table.count({ where: withAll(args.where, rowFiles.map((a) => mentionsFile(info, a))) }),
  ]);
  if (matching !== mentioning) throw refused();
  return query({ ...args, where: withAll(args.where, rowFiles.map((a) => mentionsFile(info, a))) });
}
