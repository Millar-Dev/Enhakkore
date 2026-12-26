import { Prisma } from '@prisma/client';
import { env } from '../env';
import { isSealed, tryDecryptText } from '../lib/crypto';
import { prisma } from '../lib/prisma';
import { UPLOAD_RULES, fileStorage, type UploadKind } from './storage';

/**
 * Uploaded photos and videos of held posts whose author deleted their account
 * (abusive-word moderation).
 *
 * When a deleted member's held post reaches the end of its 90-day retention,
 * its text is removed (see heldPostRetention). The files it carried are
 * deleted from storage too — but only files that are certainly that member's
 * own upload and that nothing else uses:
 *
 *  - stored by Enhakkore itself (our Cloudinary account, or this API's own
 *    storage), never a link to another site;
 *  - in a folder members upload post media into (recaps, chat media and
 *    files, experience photos), never staff media, trip images or avatars;
 *  - uploaded by the deleted member: the uploader's id is part of every
 *    stored file's name, and it must be theirs;
 *  - not used by anything else: no other record in the database mentions the
 *    file (a published recap, a chat message, a group resource, someone
 *    else's held post…). Checked right before each deletion.
 *
 * A file that fails any check is left alone. A file storage could not delete
 * (storage down, an error answer) stays listed on the held row and is tried
 * again on the next run; the text is removed on time regardless. Audit lines
 * hold counts only — no names, addresses or content.
 */

/** Folders where members upload the media of their own posts. */
export const MEMBER_UPLOAD_KINDS: UploadKind[] = ['RECAP_MEDIA', 'CHAT_MEDIA', 'CHAT_FILE', 'EXPERIENCE_PHOTO'];

/** One file waiting to be deleted. Identifiers only: no address, no content. */
export interface HeldPostFile {
  kind: UploadKind;
  assetId: string;
  resourceType?: 'image' | 'video';
}

const ID = '[A-Za-z0-9_-]{1,64}';
const UNIQUE = '[0-9a-f]{24}';

function kindOfFolder(folder: string): UploadKind | null {
  return MEMBER_UPLOAD_KINDS.find((k) => UPLOAD_RULES[k].folder === folder) ?? null;
}

/** Hosts that serve this API's own stored files. */
function ownHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (/^(?:www\.)?(?:theenhakkore\.com|enhakkore-one\.vercel\.app|enhakkore\.com)$/.test(host)) return true;
  try {
    if (host === new URL(env.apiUrl).hostname.toLowerCase()) return true;
  } catch {
    /* no usable API address configured */
  }
  // A development or test server on this machine.
  return !env.isProduction && (host === 'localhost' || host === '127.0.0.1');
}

/**
 * The stored file a link points to, when it is one this cleanup may delete
 * for this member; otherwise null (the file is left alone).
 */
export function ownUploadOf(value: string, authorId: string): HeldPostFile | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.search || url.hash || url.username || url.password) return null;

  let folder: string;
  let owner: string;
  let unique: string;
  let resourceType: 'image' | 'video' | undefined;

  if (url.hostname.toLowerCase() === 'res.cloudinary.com') {
    // https://res.cloudinary.com/<our cloud>/<image|video>/upload/<transformations>/v<version>/<folder>/<owner>/<unique>[.ext]
    const cloudName = env.storage.cloudinary?.cloudName;
    if (!cloudName) return null;
    const match = new RegExp(`^/([^/]+)/(image|video)/upload/(?:[^/]+/)*?(enhakkore/[a-z-]+)/(${ID})/(${UNIQUE})(?:\\.[a-z0-9]{1,5})?$`).exec(url.pathname);
    if (!match || match[1] !== cloudName) return null;
    resourceType = match[2] as 'image' | 'video';
    [, , , folder, owner, unique] = match as unknown as [string, string, string, string, string, string];
  } else {
    // This API's own storage: <host>/uploads/<folder>/<owner>/<unique>.<ext>
    if (!ownHost(url.hostname)) return null;
    const match = new RegExp(`^(?:/api)?/uploads/(enhakkore/[a-z-]+)/(${ID})/(${UNIQUE})\\.[a-z0-9]{1,5}$`).exec(url.pathname);
    if (!match) return null;
    [, folder, owner, unique] = match as unknown as [string, string, string, string];
  }

  const kind = kindOfFolder(folder);
  if (!kind || owner !== authorId) return null;
  return { kind, assetId: `${folder}/${owner}/${unique}`, ...(resourceType ? { resourceType } : {}) };
}

/** Every file in a held post's submitted content that this cleanup may delete for its author. */
export function filesOfHeldPost(payload: string, authorId: string): HeldPostFile[] {
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    return [];
  }
  const found = new Map<string, HeldPostFile>();
  const walk = (value: unknown, depth: number) => {
    if (depth > 6) return;
    if (typeof value === 'string') {
      const file = ownUploadOf(value.trim(), authorId);
      if (file && !found.has(file.assetId)) found.set(file.assetId, file);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) walk(item, depth + 1);
    }
  };
  walk(data, 0);
  return [...found.values()];
}

/** True when a listed entry is a well-formed member upload of this author (never trusts the list blindly). */
export function validPendingFile(value: unknown, authorId: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const { kind, assetId, resourceType } = value as Record<string, unknown>;
  if (typeof kind !== 'string' || !MEMBER_UPLOAD_KINDS.includes(kind as UploadKind) || typeof assetId !== 'string') return false;
  if (resourceType !== undefined && resourceType !== 'image' && resourceType !== 'video') return false;
  const match = new RegExp(`^(enhakkore/[a-z-]+)/(${ID})/(${UNIQUE})$`).exec(assetId);
  return !!match && match[1] === UPLOAD_RULES[kind as UploadKind].folder && match[2] === authorId;
}

/**
 * The files this cleanup will delete (or is waiting to delete) for a held post
 * of this author: those its content still carries, or, once the content is
 * removed, those still listed as waiting. Asset ids only.
 */
export function cleanupFilesOf(payload: string, authorId: string): string[] {
  if (!payload.startsWith(REMOVED_PREFIX)) return filesOfHeldPost(payload, authorId).map((f) => f.assetId);
  let listed: unknown;
  try {
    listed = (JSON.parse(payload) as { pendingFiles?: unknown }).pendingFiles;
  } catch {
    return [];
  }
  return Array.isArray(listed) ? listed.filter((f) => validPendingFile(f, authorId)).map((f) => (f as HeldPostFile).assetId) : [];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let mentionRe: RegExp | null = null;
function mentionsIn(text: string, into: Map<string, string>) {
  if (!text.includes('enhakkore/')) return;
  mentionRe ??= new RegExp(`(?:${MEMBER_UPLOAD_KINDS.map((k) => escapeRe(UPLOAD_RULES[k].folder)).join('|')})/(${ID})/${UNIQUE}`, 'g');
  for (const match of text.matchAll(mentionRe)) into.set(match[0], match[1]!);
}

/**
 * Every member upload a text mentions, as asset id → owner (the uploader's
 * account id): <member folder>/<owner>/<24 hex> anywhere in it, in a link of
 * any form. Encrypted private-message text is also read decrypted (in memory
 * only); `unreadable` when it is in the encrypted form but cannot be
 * decrypted, so what it mentions is unknown.
 */
export function uploadsMentioned(text: string): { found: Map<string, string>; unreadable: boolean } {
  const found = new Map<string, string>();
  mentionsIn(text, found);
  if (!isSealed(text)) return { found, unreadable: false };
  const plain = tryDecryptText(text);
  if (plain === null) return { found, unreadable: true };
  mentionsIn(plain, found);
  return { found, unreadable: false };
}

/**
 * Tables that never count as "using" a file: the audit trail, sign-in
 * history, and the stored file's own database copy (its key is the file's
 * name). Held posts whose content was already removed are excluded row by
 * row below: what they list is files waiting for deletion, not a use.
 */
const NOT_A_USE = new Set(['AuditLog', 'LoginEvent', 'StoredFile']);
/** The beginning of a held post's payload once its content is removed. */
export const REMOVED_PREFIX = '{"removed":"account_deleted"';

let textColumns: Array<{ delegate: string; model: string; fields: string[] }> | null = null;
function columns() {
  if (!textColumns) {
    textColumns = Prisma.dmmf.datamodel.models
      .filter((m) => !NOT_A_USE.has(m.name))
      .map((m) => ({
        model: m.name,
        delegate: m.name.charAt(0).toLowerCase() + m.name.slice(1),
        fields: m.fields.filter((f) => f.kind === 'scalar' && f.type === 'String' && !f.isList).map((f) => f.name),
      }))
      .filter((m) => m.fields.length > 0);
  }
  return textColumns;
}

type CountDelegate = { count(args: { where: unknown }): Promise<number> };

/**
 * The member uploads mentioned in private messages. Their text and
 * attachments are encrypted at rest, so a database search cannot see them;
 * each is read decrypted, in memory only, and nothing of it is kept but the
 * file ids. Throws when a message cannot be decrypted: what it mentions is
 * unknown, so no file may be treated as unused.
 */
export async function uploadsInPrivateMessages(): Promise<Set<string>> {
  const found = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.message.findMany({
      where: { encrypted: true },
      select: { id: true, body: true, attachments: true },
      orderBy: { id: 'asc' },
      take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of page) {
      for (const text of [row.body, row.attachments]) {
        const { found: mentioned, unreadable } = uploadsMentioned(text);
        if (unreadable) throw new Error('A private message could not be read to check file use.');
        for (const assetId of mentioned.keys()) found.add(assetId);
      }
    }
    if (page.length < 500) return found;
    cursor = page[page.length - 1]!.id;
  }
}

/**
 * True when any record other than the excluded ones mentions this file. Every
 * text column of every table is searched for the file's unique name, so a new
 * table that stores links is covered without a change here; private messages
 * (encrypted) are read decrypted (`inPrivateMessages`, worked out once per run
 * when given).
 */
export async function fileInUse(assetId: string, inPrivateMessages?: Set<string>): Promise<boolean> {
  for (const { delegate, model, fields } of columns()) {
    const any = fields.map((field) => ({ [field]: { contains: assetId } }));
    const where =
      model === 'ModerationHold'
        ? { AND: [{ OR: any }, { NOT: { payload: { startsWith: REMOVED_PREFIX } } }] }
        : { OR: any };
    const table = (prisma as unknown as Record<string, CountDelegate>)[delegate];
    if (!table) throw new Error('A table could not be checked for file use.');
    if ((await table.count({ where })) > 0) return true;
  }
  return (inPrivateMessages ?? (await uploadsInPrivateMessages())).has(assetId);
}

export interface FileCleanupResult {
  /** Deleted from storage now (or found already gone). */
  removed: number;
  /** Left in place because something else uses it. */
  keptInUse: number;
  /** Storage could not delete it; kept on the list for the next run. */
  waiting: number;
}

/**
 * Works through the files a held post lists for deletion. Each file is
 * checked for use right before it is deleted. Deleting is safe to repeat
 * (a file already gone counts as done), and the list on the held row only
 * changes if no other run changed it first.
 */
export async function processFiles(files: HeldPostFile[]): Promise<FileCleanupResult & { left: HeldPostFile[] }> {
  const storage = fileStorage();
  const left: HeldPostFile[] = [];
  let removed = 0;
  let keptInUse = 0;
  let inPrivateMessages: Set<string>;
  try {
    inPrivateMessages = files.length ? await uploadsInPrivateMessages() : new Set();
  } catch {
    // Unknown whether a private message uses them: nothing is deleted; tried again on the next run.
    console.warn('[held-post-retention] Private messages could not be checked for file use; files will be tried again.');
    return { removed: 0, keptInUse: 0, waiting: files.length, left: [...files] };
  }
  for (const file of files) {
    try {
      if (await fileInUse(file.assetId, inPrivateMessages)) {
        keptInUse += 1;
        continue;
      }
      await storage.remove(file.kind, file.assetId, file.resourceType ? { resourceType: file.resourceType } : undefined);
      removed += 1;
    } catch (error) {
      // No file names or addresses in logs.
      const code = (error as NodeJS.ErrnoException | undefined)?.code ?? (error instanceof Error ? error.name : 'error');
      console.warn(`[held-post-retention] A file could not be deleted yet (${String(code).slice(0, 40)}); it will be tried again.`);
      left.push(file);
    }
  }
  return { removed, keptInUse, waiting: left.length, left };
}
