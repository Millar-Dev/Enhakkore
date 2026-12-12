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
 */
export const SIZED_WIDTHS = [160, 320, 480, 640, 960, 1280] as const;

const RESIZABLE = /\.(webp|jpe?g|png|avif)$/i;
const MEMORY_BUDGET = 48 * 1024 * 1024;
const MAX_ENTRY = 2 * 1024 * 1024;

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
    const old = this.map.get(key);
    if (old) {
      this.used -= old.bytes.length;
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.used += value.bytes.length;
    for (const [k, v] of this.map) {
      if (this.used <= this.budget) break;
      this.map.delete(k);
      this.used -= v.bytes.length;
    }
  }

  get size() {
    return this.used;
  }
}

export const fileCache = new ByteCache();

/** Resizes a photo to fit the width (never enlarging) and returns WebP. */
export async function resizeTo(bytes: Buffer, width: number): Promise<CachedFile> {
  const out = await sharp(bytes, { failOn: 'none' })
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer();
  return { bytes: out, contentType: 'image/webp' };
}
