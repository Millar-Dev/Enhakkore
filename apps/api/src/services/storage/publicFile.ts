import { contentTypeOf } from './db';
import { readStored } from './local';
import { fileCache, limitTo, type CachedFile } from './sized';

/**
 * A public upload's full-size bytes: from memory when recently served, else
 * from disk or the database copy (kept in memory for the next request).
 *
 * `rel` is the part of an `/uploads/…` address after `/uploads/`. Only the
 * public half of storage is ever read (`readStored` strips `..` and odd
 * characters), so this returns exactly what a signed-out visitor could
 * download from `/uploads/…` — used both to serve those files and to read our
 * own chat photos for the safety check without a network request.
 */
export async function readPublicUpload(rel: string): Promise<CachedFile | null> {
  const cached = fileCache.get(rel);
  if (cached) return cached;
  // The same file asked for twice at once is read once.
  const pending = reading.get(rel);
  if (pending) return pending;
  const read = (async () => {
    const stored = await photoReads(() => readStored(`public/${rel}`));
    if (!stored) return null;
    const file = { bytes: stored.bytes, contentType: stored.contentType || contentTypeOf(rel.split('.').pop() ?? '') };
    fileCache.set(rel, file);
    return file;
  })().finally(() => reading.delete(rel));
  reading.set(rel, read);
  return read;
}

const reading = new Map<string, Promise<CachedFile | null>>();

/**
 * Photo reads from the database, at most two at a time. A page full of club
 * logos straight after a restart would otherwise take every database
 * connection and make ordinary requests wait behind it.
 */
const photoReads = limitTo(2);
