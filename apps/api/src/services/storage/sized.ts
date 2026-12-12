import sharp from 'sharp';

/**
 * Smaller copies of public photos for lists and cards.
 *
 * Uploaded photos are kept up to 2000px wide. A card on a phone shows them at
 * a few hundred pixels, so `/uploads/…?w=640` returns a WebP copy at that width
 * instead: often a tenth of the bytes, which matters most on mobile data.
 *
 * Only a few widths are offered, so the cache below cannot be filled with
 * endless variations. Recently served files (originals read from the database
 * and resized copies) are kept in memory up to a fixed budget, so a popular
 * photo is not fetched from the database or resized again on every request.
 *
 * Resizing costs processor time, and the API runs on a small server. Only one
 * photo is resized at a time; when several are already waiting, the caller is
 * told to send the full-size file this once (see `resizeTo`), so a page full
 * of new photos never slows down everything else the API is doing.
 */
export const SIZED_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920] as const;

const RESIZABLE = /\.(webp|jpe?g|png|avif)$/i;
const MEMORY_BUDGET = 48 * 1024 * 1024;
const MAX_ENTRY = 2 * 1024 * 1024;
const MAX_RESIZING = 1;
const MAX_WAITING = 6;

/** The offered width closest above the one asked for, or null when none applies. */
export function sizedWidth(raw: unknown, file: string): number | null {
  if (typeof raw !== 'string' || !RESIZABLE.test(file)) return null;
  const asked = Number.parseInt(raw, 10);
  if (!Number.isFinite(asked) || asked <= 0) return null;
  return SIZED_WIDTHS.find((w) => w >= asked) ?? SIZED_WIDTHS[SIZED_WIDTHS.length - 1];
}

export interface CachedFile {
  bytes: Buffer;
  contentType: string;
}

/** A small least-recently-used cache measured in bytes. */
export class ByteCache {
  private map = new Map<string, CachedFile>();
  private used = 0;

  constructor(private budget = MEMORY_BUDGET, private maxEntry = MAX_ENTRY) {}

  get(key: string): CachedFile | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, value: CachedFile) {
    if (value.bytes.length > this.maxEntry) return;
    this.drop(key);
    this.map.set(key, value);
    this.used += value.bytes.length;
    for (const [k, v] of this.map) {
      if (this.used <= this.budget) break;
      this.map.delete(k);
      this.used -= v.bytes.length;
    }
  }

  /** Forgets every entry whose key starts with `prefix` (a file and all its sized copies). */
  forget(prefix: string) {
    for (const key of [...this.map.keys()]) if (key.startsWith(prefix)) this.drop(key);
  }

  private drop(key: string) {
    const old = this.map.get(key);
    if (!old) return;
    this.used -= old.bytes.length;
    this.map.delete(key);
  }

  get size() {
    return this.used;
  }
}

export const fileCache = new ByteCache();

/** Runs the given work at most `n` at a time; the rest wait their turn, in order. */
export function limitTo(n: number) {
  let running = 0;
  const queue: Array<() => void> = [];
  return async function limited<T>(work: () => Promise<T>): Promise<T> {
    if (running >= n) await new Promise<void>((resolve) => queue.push(resolve));
    else running += 1;
    try {
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next(); // the slot passes straight to the next in line
      else running -= 1;
    }
  };
}

/**
 * Called whenever a stored file is written or deleted (keys as stored, e.g.
 * `public/enhakkore/club-logos/x.webp`), so a replaced or removed photo is
 * never served from memory afterwards.
 */
export function forgetStored(keyOrPrefix: string) {
  if (keyOrPrefix.startsWith('public/')) fileCache.forget(keyOrPrefix.slice('public/'.length));
}

let resizing = 0;
const waiting: Array<() => void> = [];

/**
 * Resizes a photo to fit the width (never enlarging) and returns WebP, or
 * null when the server is already busy resizing others: the caller then sends
 * the full-size file this once, without caching it as the small copy.
 */
export async function resizeTo(bytes: Buffer, width: number): Promise<CachedFile | null> {
  if (resizing >= MAX_RESIZING) {
    if (waiting.length >= MAX_WAITING) return null;
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  resizing += 1;
  try {
    const out = await sharp(bytes, { failOn: 'none' })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78, effort: 2 })
      .toBuffer();
    return { bytes: out, contentType: 'image/webp' };
  } finally {
    resizing -= 1;
    waiting.shift()?.();
  }
}
