import sharp from 'sharp';
import { decodeBmp, decodeIco } from './legacyImage';
import { prisma } from '../../lib/prisma';
import { forgetStored } from './sized';

/**
 * Files kept in the database.
 *
 * Hosting wipes the API's disk on every deploy, so while no image service
 * (Cloudinary) is connected every upload — and every club logo downloaded by
 * the server — is also written here and served from here when the disk copy is
 * gone. Images are shrunk first (longest side 2000px, WebP), so a 6MB phone
 * photo becomes a few hundred kilobytes.
 */

const IMAGE_MAX = 2000;

/** Formats a browser can't show (HEIC from iPhones, TIFF, BMP…) and large photos become sized WebP; GIFs and SVGs stay as they are. */
export async function processImage(bytes: Buffer, contentType: string, max = IMAGE_MAX): Promise<{ bytes: Buffer; format: string; contentType: string }> {
  let type = contentType.toLowerCase();
  // Trust the file's own first bytes over a missing or wrong type.
  if (bytes.subarray(0, 2).toString('latin1') === 'BM') type = 'image/bmp';
  else if (bytes.length > 6 && bytes.readUInt16LE(0) === 0 && [1, 2].includes(bytes.readUInt16LE(2))) type = type.includes('icon') || type === 'application/octet-stream' || type === '' ? 'image/x-icon' : type;
  if (!type.startsWith('image/')) return { bytes, format: formatOf(type), contentType: type };
  const webp = (s: ReturnType<typeof sharp>, animated = false) => s.rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, ...(animated ? { effort: 4 } : {}) }).toBuffer();
  const done = (out: Buffer) => ({ bytes: out, format: 'webp', contentType: 'image/webp' });
  // Windows bitmaps and icons: decoded here, then converted like any photo.
  if (/bmp/.test(type) || /icon|ico$/.test(type)) {
    const decoded = /bmp/.test(type) ? decodeBmp(bytes) : decodeIco(bytes);
    if (decoded && 'png' in decoded) return done(await webp(sharp(decoded.png)));
    if (decoded) return done(await webp(sharp(decoded.data, { raw: { width: decoded.width, height: decoded.height, channels: decoded.channels } })));
  }
  // Drawings (SVG) become a picture: never stored as a file that could run scripts.
  if (type === 'image/svg+xml') return done(await webp(sharp(bytes, { density: 192 })));
  // GIFs keep their animation.
  if (type === 'image/gif') {
    try { return done(await webp(sharp(bytes, { animated: true, failOn: 'none' }), true)); } catch { return { bytes, format: 'gif', contentType: type }; }
  }
  let input = bytes;
  if (/heic|heif/.test(type)) {
    try {
      // HEVC-encoded HEIC is not decodable by the bundled image library; convert it first.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const convert = require('heic-convert') as (o: { buffer: Buffer; format: 'JPEG'; quality: number }) => Promise<ArrayBuffer>;
      input = Buffer.from(await convert({ buffer: bytes, format: 'JPEG', quality: 0.92 }));
    } catch {
      input = bytes; // maybe AVIF-in-HEIF, which sharp reads directly
    }
  }
  try {
    return done(await webp(sharp(input, { failOn: 'none' })));
  } catch {
    return { bytes, format: formatOf(type), contentType: type };
  }
}

export function formatOf(contentType: string) {
  const sub = contentType.split('/')[1]?.split(';')[0]?.toLowerCase() ?? 'bin';
  return ({ jpeg: 'jpg', 'svg+xml': 'svg', quicktime: 'mov', mpeg: 'mp3', 'x-ms-bmp': 'bmp' } as Record<string, string>)[sub] ?? sub.replace(/[^a-z0-9]/g, '') ?? 'bin';
}

export function contentTypeOf(format: string) {
  const f = format.toLowerCase();
  return ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', ogg: 'audio/ogg', aac: 'audio/aac', m4a: 'audio/mp4' } as Record<string, string>)[f] ?? 'application/octet-stream';
}

export async function putStoredFile(key: string, input: Buffer, contentType: string) {
  const bytes = new Uint8Array(input);
  await prisma.storedFile.upsert({ where: { key }, create: { key, data: bytes, size: bytes.length, contentType }, update: { data: bytes, size: bytes.length, contentType } });
  // A replaced file (same name) must not be served from memory as the old one.
  forgetStored(key);
}

export async function getStoredFile(key: string) {
  return prisma.storedFile.findUnique({ where: { key } });
}

export async function hasStoredFile(key: string) {
  return !!(await prisma.storedFile.findUnique({ where: { key }, select: { id: true } }));
}

/** True when any database copy's key starts with `prefix`. */
export async function hasStoredFilePrefixed(prefix: string): Promise<boolean> {
  return !!(await prisma.storedFile.findFirst({ where: { key: { startsWith: prefix } }, select: { id: true } }));
}

/** Deletes the database copies whose key starts with `prefix`. Returns how many were deleted. */
export async function deleteStoredFiles(prefix: string): Promise<number> {
  const { count } = await prisma.storedFile.deleteMany({ where: { key: { startsWith: prefix } } });
  forgetStored(prefix);
  return count;
}
