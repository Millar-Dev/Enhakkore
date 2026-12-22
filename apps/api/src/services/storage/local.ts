import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../env';
import { ApiError } from '../../lib/http';
import { deleteStoredFiles, getStoredFile, hasStoredFile, hasStoredFilePrefixed, processImage, putStoredFile } from './db';
import { UPLOAD_RULES, type FileStorage, type RemoveResult, type UploadClaim, type UploadKind, type UploadTicket } from './index';

/**
 * Files on the local disk, for development and tests.
 *
 * The browser posts the file to this API instead of to Cloudinary, but every
 * other step is identical, so the website's upload code has a single path and
 * the real adapter is not left untested by proxy.
 *
 * This is deliberately not production storage: hosting replaces the disk on
 * every deploy, so anything written here disappears with the next release.
 */

const PUBLIC_MOUNT = '/uploads';

/** The request header a local upload carries its ticket in. */
export const UPLOAD_TICKET_HEADER = 'X-Upload-Ticket';

/** Signs short-lived permissions: an upload slot, or a link to a private file. */
function token(payload: Record<string, string | number>, ttlSeconds: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlSeconds * 1000 })).toString(
    'base64url',
  );
  const signature = crypto.createHmac('sha256', env.jwtSecret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function openToken(value: string): Record<string, string | number> {
  const [body, signature] = value.split('.');
  if (!body || !signature) throw ApiError.unprocessable('That upload link is not valid.', 'upload_token');

  const expected = crypto.createHmac('sha256', env.jwtSecret).update(body).digest('base64url');
  const given = Buffer.from(signature);
  const ours = Buffer.from(expected);
  if (given.length !== ours.length || !crypto.timingSafeEqual(given, ours)) {
    throw ApiError.unprocessable('That upload link is not valid.', 'upload_token');
  }

  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, string | number>;
  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) {
    throw ApiError.unprocessable('That upload link has expired. Try again.', 'upload_expired');
  }
  return payload;
}

/**
 * Where a file sits on disk. Public and private files are kept apart so the
 * directory served to the world cannot contain a verification document, and
 * the id is scrubbed so it can never climb out of its folder.
 */
function diskPath(kind: UploadKind, assetId: string, format: string): string {
  return path.join(env.storage.localDir, storedKey(kind, assetId, format));
}

/** The file's key in the database copy: "<visibility>/<asset id>.<format>". */
export function storedKey(kind: UploadKind, assetId: string, format: string): string {
  const safe = assetId
    .split('/')
    .map((segment) => segment.replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter(Boolean)
    .join('/');
  const safeFormat = format.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
  return `${UPLOAD_RULES[kind].visibility}/${safe}.${safeFormat}`;
}

function signContents(assetId: string, version: string): string {
  return crypto.createHmac('sha256', env.jwtSecret).update(`${assetId}:${version}`).digest('hex');
}

/** Marks a ticket as an upload permission, so no other signed link (a private-file link) can be used as one. */
const UPLOAD_PURPOSE = 'upload';

/** An upload ticket that has been checked: genuine, unexpired, for a known kind. */
export interface OpenUploadTicket {
  kind: UploadKind;
  assetId: string;
  /** When the ticket stops working, in ms. */
  expiresAt: number;
}

/**
 * Checks an upload ticket's signature, expiry, purpose and kind. Runs before a
 * single byte of the file is read, so a forged, expired or borrowed ticket
 * costs the server nothing.
 */
export function openUploadTicket(value: string): OpenUploadTicket {
  if (!value || value.length > 1024) throw ApiError.unprocessable('That upload link is not valid.', 'upload_token');
  const payload = openToken(value);
  const kind = payload.kind as UploadKind;
  if (payload.p !== UPLOAD_PURPOSE || typeof payload.assetId !== 'string' || !UPLOAD_RULES[kind]) {
    throw ApiError.unprocessable('That upload link is not valid.', 'upload_token');
  }
  return { kind, assetId: payload.assetId, expiresAt: Number(payload.exp) };
}

/**
 * True when a file has already been stored under this ticket's id (on disk or
 * in the database), which means the ticket has been used. Survives a restart,
 * unlike the in-memory record the upload route also keeps.
 */
export async function uploadAlreadyStored(kind: UploadKind, assetId: string): Promise<boolean> {
  const probe = diskPath(kind, assetId, 'x');
  const base = `${path.basename(probe, '.x')}.`;
  try {
    if (fs.readdirSync(path.dirname(probe)).some((name) => name.startsWith(base) && !name.slice(base.length).includes('.'))) return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return hasStoredFilePrefixed(storedKey(kind, assetId, 'x').replace(/\.x$/, '.'));
}

/**
 * Stores a file under a ticket the upload route has already checked, with the
 * content type worked out from the file's own bytes (never the browser's label).
 */
export async function acceptLocalUpload(
  ticket: OpenUploadTicket,
  file: { bytes: Buffer; contentType: string },
): Promise<{ assetId: string; version: string; signature: string; format: string; bytes: number }> {
  const { kind, assetId } = ticket;

  // Photos are sized and converted (HEIC, TIFF… → WebP) so every image shows in every browser.
  const processed = await processImage(file.bytes, file.contentType);
  // A picture that could not be read is refused rather than kept as unknown bytes
  // (a GIF the converter cannot animate is kept as the GIF its first bytes show it is).
  if (file.contentType.startsWith('image/') && processed.contentType !== 'image/webp' && !(file.contentType === 'image/gif' && processed.contentType === 'image/gif')) {
    throw ApiError.unprocessable('That picture could not be read. Try a JPEG or PNG.', 'file_unreadable');
  }
  const format = processed.format;
  const target = diskPath(kind, assetId, format);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, processed.bytes);
  // The database copy survives redeploys, which wipe the disk.
  await putStoredFile(storedKey(kind, assetId, format), processed.bytes, processed.contentType);

  const version = String(Math.floor(Date.now() / 1000));
  return { assetId, version, signature: signContents(assetId, version), format, bytes: processed.bytes.length };
}

/** The bytes of a stored file: the disk copy when present, else the database copy. */
export async function readStored(relKey: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  const clean = relKey.split('/').map((s) => s.replace(/[^a-zA-Z0-9_.-]/g, '')).filter((s) => s && s !== '..').join('/');
  const onDisk = path.join(env.storage.localDir, clean);
  if (fs.existsSync(onDisk)) return { bytes: fs.readFileSync(onDisk), contentType: '' };
  const row = await getStoredFile(clean);
  return row ? { bytes: Buffer.from(row.data), contentType: row.contentType } : null;
}

/** The folder in the asset id says which kind it is; private kinds share the same visibility directory. */
export function kindOfAsset(assetId: string): UploadKind {
  return (Object.keys(UPLOAD_RULES) as UploadKind[]).find((k) => assetId.startsWith(`${UPLOAD_RULES[k].folder}/`)) ?? 'VERIFICATION_DOCUMENT';
}

/**
 * True when the file was stored by this API (disk or database copy) rather than
 * by Cloudinary. Files uploaded before Cloudinary was connected live here and
 * keep being served from here after it is.
 */
export async function isStoredHere(kind: UploadKind, assetId: string, format: string): Promise<boolean> {
  const key = storedKey(kind, assetId, format);
  return fs.existsSync(path.join(env.storage.localDir, key)) || (await hasStoredFile(key));
}

/** Resolves a private-file link back to a path on disk, or throws. */
export function openLocalPrivateToken(value: string): { file: string; key: string; format: string } {
  const payload = openToken(value);
  const format = String(payload.format);
  const kind = payload.kind as UploadKind;
  return { file: diskPath(kind, String(payload.assetId), format), key: storedKey(kind, String(payload.assetId), format), format };
}

export function localStorage(): FileStorage {
  return {
    name: 'local',
    // Every file also has a database copy, which redeploys do not wipe.
    isDurable: true,

    ticket(kind: UploadKind, assetId: string, baseUrl: string): UploadTicket {
      const rule = UPLOAD_RULES[kind];
      return {
        provider: 'local',
        kind,
        uploadUrl: `${baseUrl}/api/uploads/local`,
        // The ticket travels in a header, not in the form, so it is checked
        // before the server reads any of the file (see routes/uploads.ts).
        fields: {},
        headers: { [UPLOAD_TICKET_HEADER]: token({ p: UPLOAD_PURPOSE, kind, assetId }, 15 * 60) },
        assetId,
        maxBytes: rule.maxBytes,
        accept: rule.accept,
      };
    },

    async verify(kind: UploadKind, claim: UploadClaim, baseUrl: string) {
      const expected = signContents(claim.assetId, claim.version);
      const given = Buffer.from(claim.signature ?? '');
      const ours = Buffer.from(expected);
      if (given.length !== ours.length || !crypto.timingSafeEqual(given, ours)) {
        throw ApiError.unprocessable('That upload could not be verified.', 'upload_unverified');
      }

      const format = (claim.format ?? 'bin').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const file = diskPath(kind, claim.assetId, format);
      const inDb = !fs.existsSync(file) && (await hasStoredFile(storedKey(kind, claim.assetId, format)));
      if (!fs.existsSync(file) && !inDb) {
        throw ApiError.unprocessable('That upload could not be found.', 'upload_missing');
      }

      const rule = UPLOAD_RULES[kind];
      return {
        assetId: claim.assetId,
        url: rule.visibility === 'public' ? `${baseUrl}${PUBLIC_MOUNT}/${claim.assetId}.${format}` : null,
        format,
        bytes: inDb ? (claim.bytes ?? 0) : fs.statSync(file).size,
      };
    },

    async privateUrl(assetId: string, format: string, baseUrl: string) {
      const kind = kindOfAsset(assetId);
      const value = token({ kind, assetId, format }, 600);
      return `${baseUrl}/api/uploads/file/${value}`;
    },

    async remove(kind: UploadKind, assetId: string): Promise<RemoveResult> {
      // Every copy of this file on disk, whatever its format: pictures
      // (webp, jpg…), videos and voice notes (mp4, webm, mov, m4a…), documents.
      const probe = diskPath(kind, assetId, 'x');
      const dir = path.dirname(probe);
      const base = `${path.basename(probe, '.x')}.`;
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      let removed = 0;
      for (const name of names) {
        if (!name.startsWith(base) || name.slice(base.length).includes('.')) continue;
        fs.rmSync(path.join(dir, name), { force: true });
        removed += 1;
      }
      // And its database copy, which outlives the disk on hosting.
      removed += await deleteStoredFiles(storedKey(kind, assetId, 'x').replace(/\.x$/, '.'));
      return removed > 0 ? 'deleted' : 'missing';
    },
  };
}

export const LOCAL_PUBLIC_MOUNT = PUBLIC_MOUNT;
